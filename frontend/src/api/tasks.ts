import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { isOffline } from '../lib/connection'
import { addNow, canQueue, dropAdded, editNow, useOutbox } from '../lib/outbox'
import { withTasks } from '../lib/outboxRules'
import { api, ApiError } from './client'
import type { Repeat, Task, TaskFilter, TasksResponse } from './types'
import { withLink } from '../lib/taskLink'
import { wentWell } from '../lib/wentWell'

export function useTasks(filter: TaskFilter, enabled = true) {
  const ops = useOutbox()
  const query = useQuery({
    queryKey: ['tasks', filter],
    queryFn: () => api.get<TasksResponse>(`/api/tasks?status_filter=${filter}`),
    enabled,
  })
  // What was done with no internet and isn't on the server yet shows as if it were.
  const data = useMemo(
    () => query.data && { ...query.data, tasks: (ops.length && filter !== 'done' ? withTasks(query.data.tasks, ops) : query.data.tasks).map(withLink) },
    [query.data, ops, filter],
  )
  return { ...query, data } as typeof query
}

// Not everything under the key 'tasks' is a list of to-dos: the Now cards (api/boards.ts) are kept there too, to be loaded again with
// them. So each change below looks for `tasks` first.

// What a to-do was before a change, for the server to see whether somebody else changed it too. Taken in onMutate, before the lists
// show the change; the same variables object comes to mutationFn.
const seen = new WeakMap<object, Task | undefined>()
function look(client: QueryClient, vars: object, id: number) {
  seen.set(vars, client.getQueriesData<TasksResponse>({ queryKey: ['tasks'] }).flatMap(([, d]) => d?.tasks ?? []).find((t) => t.id === id))
}
function change(vars: object, id: number, fields: Partial<Record<keyof Task, unknown>>, alsoSeen: (keyof Task)[] = []) {
  const was = seen.get(vars)
  const keys = [...(Object.keys(fields) as (keyof Task)[]), ...alsoSeen]
  const before = was ? Object.fromEntries(keys.map((k) => [k, was[k] ?? null])) : {}
  return editNow('edit_task', id, was?.description ?? String(fields.description ?? 'A to-do'), fields, before, (at) => api.patch(`/api/tasks/${at}`, fields))
}

export interface ItemEdit {
  description?: string
  due_date?: string | null
  due_time?: string | null
  remind_on?: string | null
  remind_time?: string | null
  remind_before?: number | null
  remind_email?: boolean
  repeat?: Repeat | null
  list_id?: number | null
  detail?: string | null
  link?: string | null // its address
}

// Edits an item's wording, deadline, repeat, list or detail. A field sent as null clears it.
// The change is shown the instant it is made (the sheet and the row update straight away) and put back if the server says no.
export function useEditTask() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (vars: { taskId: number } & ItemEdit) => {
      const { taskId, ...fields } = vars
      return change(vars, taskId, fields)
    },
    onMutate: async (vars) => {
      const { taskId, ...fields } = vars
      look(queryClient, vars, taskId)
      if (canQueue() && isOffline()) return undefined // the queue shows it (useTasks)
      await queryClient.cancelQueries({ queryKey: ['tasks'] })
      const previous = queryClient.getQueriesData<TasksResponse>({ queryKey: ['tasks'] })
      queryClient.setQueriesData<TasksResponse>({ queryKey: ['tasks'] }, (old) =>
        old?.tasks ? { ...old, tasks: old.tasks.map((t) => (t.id === taskId ? ({ ...t, ...fields } as unknown as Task) : t)) } : old,
      )
      return { previous }
    },
    onError: (_err, _vars, context) => {
      context?.previous.forEach(([queryKey, data]) => queryClient.setQueryData(queryKey, data))
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] })
      queryClient.invalidateQueries({ queryKey: ['lists'] })
    },
  })
}

// Typed straight into a list's quick-add box.
export function useCreateItem() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { description: string; list_id: number | null; due_date?: string | null; due_time?: string | null; repeat?: Repeat | null; initiative_id?: number | null }) =>
      canQueue() ? addNow('add_task', body.description, body) : api.post<{ id: number }>('/api/tasks', body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] })
      queryClient.invalidateQueries({ queryKey: ['lists'] })
    },
  })
}

export function useDeleteItem() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (taskId: number) => {
      if (taskId < 0) {
        if (await dropAdded(taskId)) return
        throw new ApiError(400, 'It is just being saved. Try again in a moment.')
      }
      if (isOffline()) throw new ApiError(0, 'Deleting needs a connection. You can tick it off now, and delete it when you are back online.')
      return api.delete(`/api/tasks/${taskId}`)
    },
    // Gone from the list the instant it is swiped away; put back if the server says no.
    onMutate: async (taskId) => {
      await queryClient.cancelQueries({ queryKey: ['tasks'] })
      const previous = queryClient.getQueriesData<TasksResponse>({ queryKey: ['tasks'] })
      queryClient.setQueriesData<TasksResponse>({ queryKey: ['tasks'] }, (old) => (old?.tasks ? { ...old, tasks: old.tasks.filter((t) => t.id !== taskId) } : old))
      return { previous }
    },
    onError: (_err, _id, context) => {
      context?.previous.forEach(([queryKey, data]) => queryClient.setQueryData(queryKey, data))
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] })
      queryClient.invalidateQueries({ queryKey: ['lists'] })
    },
  })
}

// Both mutations below update the cached task list optimistically (flip
// status/owner the instant you click, before the network round-trip even
// resolves) rather than waiting on the server and only then re-rendering -
// otherwise the gap between "click" and "the invalidated query refetches"
// is exactly when the button's disabled/dimmed style shows, which reads as
// "broken" rather than "in progress" for something as quick as a checkbox
// tap. onSettled still invalidates so the real counts (overdue/due soon/
// etc., which aren't worth recomputing client-side) catch up right after.

// A repeating item (`repeats`) isn't closed when ticked - the server moves it to its next
// date - so it isn't shown as done in the meantime either; the refetch brings the new date.
export function useUpdateTaskStatus() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (vars: { taskId: number; status: 'open' | 'done'; repeats?: boolean }) => change(vars, vars.taskId, { status: vars.status }, ['due_date']),
    onMutate: async (vars) => {
      const { taskId, status, repeats } = vars
      look(queryClient, vars, taskId)
      if (repeats || (canQueue() && isOffline())) return { previous: [] as ReturnType<typeof queryClient.getQueriesData<TasksResponse>> }
      await queryClient.cancelQueries({ queryKey: ['tasks'] })
      const previous = queryClient.getQueriesData<TasksResponse>({ queryKey: ['tasks'] })
      queryClient.setQueriesData<TasksResponse>({ queryKey: ['tasks'] }, (old) =>
        old?.tasks ? { ...old, tasks: old.tasks.map((t) => (t.id === taskId ? { ...t, status } : t)) } : old,
      )
      return { previous }
    },
    onSuccess: (_done, { status }) => {
      if (status === 'done') wentWell()
    },
    onError: (_err, _vars, context) => {
      context?.previous.forEach(([queryKey, data]) => queryClient.setQueryData(queryKey, data))
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] })
      queryClient.invalidateQueries({ queryKey: ['lists'] })
      queryClient.invalidateQueries({ queryKey: ['people'] }) // what is open and coming up with someone
    },
  })
}

// Priority, reminder date and category of a task: changed on the card, so the list updates the instant you tap.
export function useUpdateTaskFields() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (vars: { taskId: number; fields: Partial<Pick<Task, 'priority' | 'remind_on' | 'remind_time' | 'remind_before' | 'initiative_id'>> }) =>
      change(vars, vars.taskId, vars.fields),
    onMutate: async (vars) => {
      const { taskId, fields } = vars
      look(queryClient, vars, taskId)
      if (canQueue() && isOffline()) return undefined
      await queryClient.cancelQueries({ queryKey: ['tasks'] })
      const previous = queryClient.getQueriesData<TasksResponse>({ queryKey: ['tasks'] })
      queryClient.setQueriesData<TasksResponse>({ queryKey: ['tasks'] }, (old) =>
        old?.tasks ? { ...old, tasks: old.tasks.map((t) => (t.id === taskId ? { ...t, ...fields } : t)) } : old,
      )
      return { previous }
    },
    onError: (_err, _vars, context) => {
      context?.previous.forEach(([queryKey, data]) => queryClient.setQueryData(queryKey, data))
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['tasks'] })
      queryClient.invalidateQueries({ queryKey: ['lists'] })
    },
  })
}

// To-dos of one heading, or entries of one list, in the order they were just dragged into. Shown at once, put back if it can't be kept.
export function useOrderTasks() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (ids: number[]) => api.put('/api/tasks/order', { ids }),
    onMutate: async (ids) => {
      await queryClient.cancelQueries({ queryKey: ['tasks', 'all'] })
      const before = queryClient.getQueryData<TasksResponse>(['tasks', 'all'])
      queryClient.setQueryData<TasksResponse>(['tasks', 'all'], (old) =>
        old?.tasks ? { ...old, tasks: old.tasks.map((t) => (ids.includes(t.id) ? { ...t, sort_order: ids.indexOf(t.id) + 1 } : t)) } : old)
      return { before }
    },
    onError: (_e, _ids, context) => {
      if (context?.before) queryClient.setQueryData(['tasks', 'all'], context.before)
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['tasks'] }),
  })
}
