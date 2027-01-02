import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, fetchBlob } from './client'

// Documents, checklists of them, and saved links (api/routers/documents.py).

export interface DocumentItem {
  id: number
  title: string
  description: string | null
  category: string
  doc_type: string | null
  tags: string[] | null
  owner: string | null
  person_id: number | null
  initiative_id: number | null
  file_name: string
  mime_type: string
  size_bytes: number
  issue_date: string | null
  expiry_date: string | null
  created_at: string
  locked: boolean
  has_thumbnail: boolean
  in_drive?: boolean // the file itself stayed in their Google Drive
}

// One thing that was asked for ("Mom's PAN card") and the files that may be it.
export interface DocumentGroup {
  label: string
  matches: DocumentItem[]
  best: number | null
  state: 'ok' | 'missing' | 'expired'
}

export interface DocumentAnswer {
  answer?: string
  groups: DocumentGroup[]
  bundle?: string
}

export interface BundleItem {
  type: string | null
  label: string
  owner: string
}

export interface BundleState {
  id: number
  title: string
  groups: (DocumentGroup & BundleItem)[]
  ready: number
  total: number
}

export interface LinkCardData {
  task_id: number
  title: string
  list: string | null
  why: string | null
  url: string
  image: string | null
  source: string | null
  minutes: number | null
  by: string | null
  kind: string | null
  known?: boolean
}

interface Listing {
  ready: boolean
  reads_pictures: boolean
  documents: DocumentItem[]
}

export const useDocuments = () => useQuery({ queryKey: ['documents'], queryFn: () => api.get<Listing>('/api/documents') })
export const useBundles = () =>
  useQuery({ queryKey: ['documents', 'bundles'], queryFn: () => api.get<{ bundles: BundleState[]; templates: { title: string; items: BundleItem[] }[] }>('/api/documents/bundles') })

export function uploadDocument(file: File, options: { locked: boolean; words: string; spaceId?: number | null }) {
  const form = new FormData()
  form.append('file', file, file.name)
  form.append('locked', String(options.locked))
  form.append('words', options.words)
  if (options.spaceId) form.append('space_id', String(options.spaceId))
  return api.post<DocumentItem>('/api/documents', form)
}

// A changed expiry date makes, moves or removes a to-do, so those are read again too.
export function useRefreshDocuments() {
  const queryClient = useQueryClient()
  return () => {
    for (const key of ['documents', 'tasks']) queryClient.invalidateQueries({ queryKey: [key] })
  }
}

export type DocumentFields = Partial<Pick<DocumentItem, 'title' | 'description' | 'category' | 'owner' | 'expiry_date' | 'locked'>>

export function useUpdateDocument() {
  const refresh = useRefreshDocuments()
  return useMutation({ mutationFn: ({ id, fields }: { id: number; fields: DocumentFields }) => api.patch<DocumentItem>(`/api/documents/${id}`, fields), onSuccess: refresh })
}

export function useDeleteDocument() {
  const refresh = useRefreshDocuments()
  return useMutation({ mutationFn: (id: number) => api.delete(`/api/documents/${id}`), onSuccess: refresh })
}

export const useSearchDocuments = () => useMutation({ mutationFn: (text: string) => api.post<DocumentAnswer>('/api/documents/search', { text }) })

export function useAddBundle() {
  const refresh = useRefreshDocuments()
  return useMutation({ mutationFn: (body: { title: string; items: BundleItem[] }) => api.post('/api/documents/bundles', body), onSuccess: refresh })
}

export function useDeleteBundle() {
  const refresh = useRefreshDocuments()
  return useMutation({ mutationFn: (id: number) => api.delete(`/api/documents/bundles/${id}`), onSuccess: refresh })
}

export const documentFile = (id: number) => fetchBlob(`/api/documents/${id}/file`)
export const documentZip = (ids: number[]) => fetchBlob('/api/documents/zip', { method: 'POST', body: JSON.stringify({ ids }) })

// The small picture, kept as an object URL while the app is open.
export function useDocumentThumbnail(id: number, enabled: boolean) {
  return useQuery({
    queryKey: ['document-picture', id],
    meta: { handlesOwnErrors: true }, // the icon is shown instead (the file may have been deleted since)
    retry: false,
    queryFn: async () => URL.createObjectURL(await fetchBlob(`/api/documents/${id}/thumbnail`)),
    enabled,
    staleTime: Infinity,
    gcTime: Infinity,
  })
}

const refreshLinks = (queryClient: ReturnType<typeof useQueryClient>) => {
  for (const key of ['tasks', 'lists']) queryClient.invalidateQueries({ queryKey: [key] })
}

export function useSaveLink() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { text: string; title?: string; space_id?: number | null }) => api.post<{ answer: string; known: boolean; link: LinkCardData }>('/api/links', body),
    onSuccess: () => refreshLinks(queryClient),
  })
}

export function useLinkWhy() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ taskId, text }: { taskId: number; text: string }) => api.post<{ link: LinkCardData }>(`/api/links/${taskId}/why`, { text }),
    onSuccess: () => refreshLinks(queryClient),
  })
}

export function useEditLink() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ taskId, ...fields }: { taskId: number; why?: string; tags?: string[]; space_id?: number | null }) => api.patch(`/api/links/${taskId}`, fields),
    onSuccess: () => refreshLinks(queryClient),
  })
}
