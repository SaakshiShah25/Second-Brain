import { useState } from 'react'
import { ChevronDown, Compass, Smile } from 'lucide-react'
import FeedbackMenu from '../components/FeedbackMenu'
import { useTour } from '../components/TourGate'
import InstallSettings from '../components/InstallSettings'
import { ListGroup, ListRow } from '../components/ListGroup'
import PageHeader from '../components/PageHeader'

// You > Help & FAQ. Short answers that say what actually happens in this app - when a feature changes,
// change its answer here (and in the README / docs/TEST_PACK.md) in the same commit.
const SECTIONS: { title: string; items: { q: string; a: string }[] }[] = [
  {
    title: 'Getting started',
    items: [
      {
        q: 'What can I type or say?',
        a: 'Anything you want to remember or do. “Call with Rohan - he’s unsure about pricing, send him the comparison by Friday 5pm” becomes a note with its key points and a to-do with a date. A single line like “buy milk” just becomes a to-do. You can type, or tap the mic and talk.',
      },
      {
        q: 'How do I ask about my notes?',
        a: 'On the Home tab, ask in your own words - “what did I note about pricing?”, “what’s overdue?”. The answer comes from your own notes and tasks, and a chip under it shows which note it used (tap it to open that note). You can carry on from there: after “Where does Priya live?”, just ask “and when is her birthday?”. Ask about any day too: “how does my day look?”, “what do I have on Friday?”, “anything urgent?”. You can also say who someone is to you, once that is saved: “what did my manager ask for?”. Questions like “what did I do last week?” or “how much have I spent on repairs?” work too. If it isn’t saved, it says so instead of guessing.',
      },
      {
        q: 'What are Home, Calendar, Spaces and You?',
        a: 'Home is where you log things, and ask questions. Swipe right (or tap the lines at the top left) for your chats. “My today” at the top opens a page about your day. Calendar shows your days: to-dos, reminders, birthdays and, if you connect it, Google Calendar. Spaces is everything you logged, grouped by area of your life (Work, Family, Health…). You holds what is yours: your memory, people, meetings, documents, links and the settings.',
      },
    ],
  },
  {
    title: 'Notes and tasks',
    items: [
      {
        q: 'It put my note in the wrong space. How do I change it?',
        a: 'Right under the reply, tap the pencil next to the space name and pick another - its to-dos move with it. You can also open a to-do and change its Category, or press and hold a to-do on Today and drag it onto a space chip. On Today, the box at the bottom adds to the space chip you have selected; type @ and a space name to use another for one note.',
      },
      {
        q: 'Can I take back a note I just logged?',
        a: 'Yes - tap Undo under the reply. It removes that note and the to-dos it created. Later, you can delete a note from Spaces → its page → Source notes, or delete a to-do from its sheet.',
      },
      {
        q: 'How do due dates, reminders and repeats work?',
        a: 'Say them naturally: “tomorrow at 5pm”, “every Monday”, “on the 20th”. To change one later, tap the to-do: you can edit the wording, date, time and repeat, set a priority (high, normal, low) and pick a reminder (a reminder doesn’t need a due date: just choose the day and time). Turn on notifications in Settings to get reminders on your phone.',
      },
      {
        q: 'Can I put a link on a to-do?',
        a: 'Yes. Write the to-do and paste the link after it: “Compare prices for the new fridge” and the address. The to-do keeps your words, and the link shows under them as a small button with the site’s name; tap it to open the page. To add, open or remove one later, tap the to-do. A link pasted with nothing to do beside it is saved to your links instead.',
      },
      {
        q: 'Can I get reminders by email?',
        a: 'Yes, when it is switched on for this app. Open a to-do’s reminder and turn on “Also by email”: the email comes at the same moment, to the address you sign in with. In Settings → Notifications you can also have a morning email with what is overdue, due today and in the next three days. What is in a Private space is never written in an email; it only says that something is there.',
      },
      {
        q: 'Is there a quick way in from my home screen?',
        a: 'On Android, once MyConfía is installed, press and hold its icon: Speak, To-dos, Record a meeting and Spaces open directly. An iPhone doesn’t offer this for apps added from a website.',
      },
      {
        q: 'Why did MyConfía send me a “Long time no see” notification?',
        a: 'If you have notifications on and haven’t opened MyConfía for 3 days, you get a friendly check-in around midday (by your first name, if you gave one) inviting you to take a quick look at your to-dos. If you are still away it comes again after three more quiet days, and stops once you have been away for a month. Opening the app any time starts the count again. To stop them, switch off both the morning and evening summary in Settings → Notifications, or turn Task reminders off.',
      },
      {
        q: 'How do I change a to-do?',
        a: 'Tap it, wherever you see it, then “Edit” to rewrite the words or the details. Its space and its priority are right under them; tap either to change it, or a day to move it. It saves as you go, so there is nothing to confirm.',
      },
      {
        q: 'Can I speak into a note?',
        a: 'Yes. Open any note and tap Speak at the bottom. What you say goes in where your cursor is, and you can change it like anything you typed. In a space, Notes → Speak starts a new note this way. Private spaces have no Speak button, because turning speech into words uses an AI provider.',
      },
      {
        q: 'Can I change the order of things?',
        a: 'Yes. Hold something for a moment, then drag it up or down: a card on a space’s page, a to-do or a list entry in a space, or a space in the list of spaces. To-dos stay under their own heading (Today, Next 7 days…), because that comes from their date.',
      },
      {
        q: 'How do I plan something for a day?',
        a: 'Open Calendar, tap the day, and write it under “Add to this day”. Pick a time if it has one, and you are reminded.',
      },
      {
        q: 'How are my to-dos sorted?',
        a: 'Open You → My to-dos, or “All to-dos” in My today. It opens on All: every open to-do, from every space. Pick a space at the bottom to see only that one. Today lists what needs you, overdue first: overdue, due today (or reminded today), and high priority. Anything dated tomorrow or later is under Upcoming; undated ones are under Anytime. Each to-do is counted once, so Today + Upcoming + Anytime adds up to All. A date on a to-do is always its due date; the bell is its reminder - orange when one is coming, and you can tap it to see when.',
      },
      {
        q: 'What is the box at the bottom of the to-dos page?',
        a: 'The same input as Home, but it only saves: whatever you type or say becomes to-dos and notes, and a card shows exactly what was filed (with Undo). It never answers questions - if you ask one, it points you to Home and keeps your text.',
      },
      {
        q: 'Can I create or delete a space by typing?',
        a: 'Yes, on the Home tab. “Create a workspace called IBM and add this task: send the deck tomorrow” makes the space and files the task in it. “Delete the space Work” asks you to confirm first; its notes, to-dos and lists move to Others rather than being deleted. You can also manage spaces from the sliders button on Today and Spaces, or open the space and tap ••• to rename, share or delete it. On the Spaces tab, press and hold a space and drag it to reorder.',
      },
      {
        q: 'What is different on a laptop or desktop?',
        a: 'Your spaces are listed in the sidebar, and a space’s board is four cards wide. The to-dos page has a slim line of counts across the top (pick one to see only those) and what you added lately on the right. Press ⌘K (Ctrl+K on Windows) or use Search in the sidebar to find any space, list, to-do or note. Details open in a panel on the right. Press ? to see the keyboard shortcuts.',
      },
      {
        q: 'What does “Clear chat” do?',
        a: 'It empties the conversation on the Home screen of this device, after asking you to confirm. Your notes and to-dos are not touched - they stay in your spaces. The button is the eraser at the top right. The chat shows the date wherever a new day starts; a few older messages may have none, if their date was never recorded.',
      },
      {
        q: 'What are lists?',
        a: 'Things you collect rather than do - books, movies, places. Say “add Dune to my reading list” and it lands in the right list. “Create a reading list in Personal” makes one, and so does the + beside Lists on a space’s page. All the lists of a space are together there, closed; tap one to open it, tick things and add to it.',
      },
    ],
  },
  {
    title: 'Documents and links',
    items: [
      {
        q: 'How do I keep a document?',
        a: 'You → My documents → +, or the + next to the chat box. Take a photo or choose a file (up to 15 MB), say what it is (“Mom’s passport”, “Sem 2 marksheet”) and save. It is called what you called it; to rename it, open it and tap the pencil. Every file is encrypted before it is stored.',
      },
      {
        q: 'How do I get it back?',
        a: 'Ask, in the chat or in the Documents search box: “my passport and Mom’s PAN card”. The files come up ticked, and Share sends them to WhatsApp or mail, or Download gives you one ZIP.',
      },
      {
        q: 'What is “Just keep it locked”?',
        a: 'You choose for each file. Locked means no AI ever sees the file, its name or its details; MyConfía goes only by what you typed. “Read and file it” lets AI name it once and find its dates, so you can also ask about what is in it.',
      },
      {
        q: 'Will it tell me before something expires?',
        a: 'Add the expiry date to a document. A read document gets its own to-do, like “Renew passport”, with a reminder in good time (about six months for a passport). A locked one shows on Home in its last 30 days instead.',
      },
      {
        q: 'What are checklists?',
        a: 'For a visa, a home loan, rent or KYC: Documents → New checklist. It shows what you have, what is missing and what has expired. You can also just ask for “visa documents”.',
      },
      {
        q: 'How do I save a link to watch or read later?',
        a: 'Paste it in the chat box. It goes to To watch, Articles, To buy, To listen or Places to visit, with its title and picture. Add “Rohan said watch this” to remember who suggested it. On Android, with MyConfía installed, use Share → MyConfía from any app. iPhones don’t allow that for apps added from the browser, so paste the link there. Then ask “I have 20 minutes, what should I watch?”',
      },
    ],
  },
  {
    title: 'Boards',
    items: [
      {
        q: 'What is the board in a space?',
        a: 'A space is one page of cards that show what it holds: to-dos, its lists, notes, people, birthdays. The Spaces page shows them as tiles, each in its own colour, with how many to-dos, lists and notes are in it and what is overdue or due today. Tap a card to see all of that kind, and the arrow at the top to come back. Tap a to-do’s words to open just that one. Cards only show what is already saved, so removing one never deletes a note or a to-do. ••• → Arrange this page lets you move, widen or remove cards.',
      },
      {
        q: 'How do I track something, like blood pressure or water?',
        a: 'Open a space, tap “Add a card” and describe it: “a tracker for Dad’s BP”, “8 glasses of water a day”, “meditate every day”, “countdown to the trip on 14 February”. You see the card before it is added. Then tap it to log, or just say it anywhere: “Dad BP 130/85”. Tap the card to see earlier entries or remove a wrong one. Removing the card deletes its entries, and you are asked first.',
      },
      {
        q: 'Does each space have its own chat?',
        a: 'There is one chat, on Home. Open it from a space and it is about that space: what you save goes there and answers look there first. Tap the ✕ on the space’s name to go back to everything. If a chat gets long, start a new one with the button at the top right. Swipe right on Home for all your chats, by day; hold one to rename or delete it.',
      },
      {
        q: 'What is “My today” at the top of Home?',
        a: 'A page about your day: one sentence on how it looks, what is next and how soon, then what is overdue, your schedule, your to-dos and anything marked high priority. Below that: what you gave to others, tomorrow, and what is coming up. “Move to today” brings everything overdue to today in one tap. The number on the button is how many things still need you.',
      },
      {
        q: 'Why is this under Coming up?',
        a: 'Each card in My today says why it is there: “In 6 days”, “Expires in 20 days”. They are picked by simple rules, not by AI, a few at most. “Later” hides one until tomorrow. Ideas and to-dos you left for a while are in Rediscover, one at a time: do it, pick a day, keep it for next week, or let it go.',
      },
      {
        q: 'Where can I see everything it remembers?',
        a: 'You → My memory. Every fact is listed by person in plain words. Tap one to see the note it came from, change it, or forget it.',
      },
    ],
  },
  {
    title: 'People',
    items: [
      {
        q: 'How does someone get into People?',
        a: 'Mention them in a note. If you met them or noted something about them, they are added, and the reply says so. If the name only comes up in a to-do (“call Ravi”), you are asked “Add Ravi to People?” instead. You can also add someone yourself in You → My people. That page starts with what is coming up in the next 30 days (a birthday, a to-do, a trip), then everyone as a tile: who you wrote about last first, or A to Z. A note that involves no one works exactly as before.',
      },
      {
        q: 'What does it remember about a person?',
        a: 'Lasting things you said, such as their family, work, city or what they like. A birthday or anniversary is saved as a date and becomes a yearly reminder that stays on its list and only appears under Upcoming in the week before the day. Health, money, religion and politics are not turned into facts - they stay in your note only. Edit a note and what was learned from the changed lines is updated too. On a person’s page each fact has an icon for what it is; tap one to see when it was noted, change since when it is true, edit it or forget it. Facts behave in four ways. Dates that never change (birthday, anniversary, where they are from) are not overwritten: if a note says something different you are asked “Update it?”. Things with one value at a time (job, company, city, number of children) are replaced by the newer one, and the old one moves to “Earlier” on their page. Things that pile up (likes, hobbies, family) are added, and one is dropped only when you say it ended (“no longer plays golf”, “doesn’t like tea any more”). Things that last a while (“on vacation till 4 January”) fade out by themselves after their end date. The page lists the notes they are in, one line each - tap one to read it.',
      },
      {
        q: 'It asked “Which Priya did you mean?”',
        a: 'You have more than one. Your note is already saved; pick who it was about, choose “Someone new”, or Skip. Unanswered questions wait at the top of the People page (You → People).',
      },
      {
        q: 'It linked a note to the wrong person.',
        a: 'Tap ✕ beside the name under the reply, or on the note on their page. The note stays; only the link and what was learned from it are removed. If one person ended up twice, open one and choose “Merge with someone else”.',
      },
      {
        q: 'How do I prepare before I meet someone?',
        a: 'Open their page and tap Recap for a short summary written from what you have saved: who they are, what you last talked about, your open to-dos with them and what is coming up. What is already saved shows at once, and the short text follows a few seconds later. It counts as one of your questions for the day; tapping it again when nothing has changed costs nothing. Anything dated in the next 30 days - a birthday, a to-do, a trip - is under “Coming up” on their page.',
      },
      {
        q: 'Where do I see my last conversation with someone?',
        a: 'On their page, tap Last talk. It shows the day you logged the newest note about them, and a summary of it. “Open the note” shows all of it.',
      },
      {
        q: 'Can I ask about one person?',
        a: 'Yes. On their page, tap Ask and type, for example “what did we decide about the offsite?” or “does she have kids?”. It answers only from what you saved about that person, with the notes it used under the answer, and counts as one of your questions for the day.',
      },
      {
        q: 'What can I ask about people?',
        a: 'On Home, for example “what do I know about Priya?”, “what do I owe Priya?” or “who suggested changing the pricing page?”. Ask about the past (“where did she work before?”) and the earlier facts are included, with their dates.',
      },
    ],
  },
  {
    title: 'Voice',
    items: [
      {
        q: 'How does voice work?',
        a: 'Tap the mic, wait for the short rising sound, talk, then tap the square to finish - a falling sound tells you it has stopped. (A phone on silent may not play them.) The words appear in the box for you to read and fix before you send - nothing is saved until you press send. Use the pause button to stop for a moment, or the bin to throw the recording away. If your browser blocked the microphone, allow it from the lock icon by the address bar (on Android: Settings → Apps → MyConfía → Permissions).',
      },
    ],
  },
  {
    title: 'Meetings',
    items: [
      {
        q: 'How do I record a meeting?',
        a: 'Home → + → Record a meeting (or You → My meetings). Say who is there and where if you like, ask everyone if it is all right, and start. A red bar with a timer stays on top while it runs, on every page. Press Stop and you get one page: a summary, what was decided, what you promised (already in your to-dos), what they promised, and what you learned about them.',
      },
      {
        q: 'Can I lock my phone while it records?',
        a: 'Not yet. Browsers stop the microphone when the screen goes off, so the app keeps the screen on. If the app closes or the connection drops, what was recorded is safe on your phone: open the app again and choose “Make the summary”.',
      },
      {
        q: 'Why does it ask “Who promised this?”',
        a: 'The recording doesn’t say who is speaking, so “I’ll send it” could be you or them. When it isn’t clear, you decide with one tap instead of us guessing. Names can be heard wrong too: check “Was this with…?”, and the meeting is added to those people’s pages.',
      },
      {
        q: 'What happens to the sound?',
        a: 'It is turned into words in pieces of about a minute and never stored on our server; your phone deletes each piece once that is done. The words are kept, encrypted, until you delete them.',
      },
    ],
  },
  {
    title: 'Connected apps',
    items: [
      {
        q: 'How do I use MyConfía inside Claude or ChatGPT?',
        a: 'Settings → Connected apps shows an address. Add it there as a custom connector; you are sent back here to sign in and choose what it may see. Then ask it for your to-dos, or tell it to save something.',
      },
      {
        q: 'What can a connected app see?',
        a: 'Only the spaces you switch on. Spaces that look private (Health, Money, Family…), things in no space and your documents start off, and the files themselves and locked documents are never given. You also choose whether it may add and change things or only read. What it reads goes to the company behind it, under that company’s terms. An app you connected before this choice existed keeps seeing everything except documents until you narrow it.',
      },
      {
        q: 'How do I see what it read, or stop it?',
        a: 'Settings → Connected apps → tap the app. “What it did” lists each time it read or changed something, for 90 days. Pause stops it until you resume it; Disconnect cuts it off for good.',
      },
      {
        q: 'What does Google Calendar do here?',
        a: 'Its events show in Calendar and in My today, beside your own to-dos. Tap one to see where it is and who is coming, or to record the meeting. It only looks: nothing in Google is changed, and the events are not saved here. What you add in Calendar stays in MyConfía as a to-do, and is not written to Google. Turn it on in Calendar, or in Settings → Google and email.',
      },
      {
        q: 'What about Google Drive and email?',
        a: 'From Drive you pick single files. They show up in Documents and stay in Drive, and nothing else in your Drive can be opened. For email you get a private address: forward a bill or a ticket from the email you sign in with, and attachments go to Documents while a plain email becomes a note. Mail from anyone else is dropped. You can change or stop the address in Settings.',
      },
    ],
  },
  {
    title: 'Sharing a space',
    items: [
      {
        q: 'How do I share a space with someone?',
        a: 'Open the space and tap the person with a + at the top. Choose “Edit” or “View only”, tap Invite, and send them the link. Each link lets in one person, and works until it is used or you cancel it.',
      },
      {
        q: 'What will they see?',
        a: 'Everything in that space: what is there now and whatever you add later. They never see your other spaces, what you have saved about people, locked documents, or files that are in your Google Drive. If one message of yours was about two spaces, they see only the part that belongs to this one.',
      },
      {
        q: 'Who can change what?',
        a: 'People who can edit may add notes and to-dos, and tick, reword or hand out any to-do. They can change or delete only the notes they wrote, and delete only what they added. You can do everything, and you can change what someone may do or remove them at any time.',
      },
      {
        q: 'How do I give a to-do to someone?',
        a: 'Open the to-do and choose their name under “Who does it”. The reminder then goes to them instead of you, and it moves to their to-do page. You still find it in the space and under All.',
      },
      {
        q: 'How do I stop sharing?',
        a: 'Open the space, tap the person with a + and choose “Stop sharing”. Everyone loses access at once and the links stop working. What they added stays in the space. To take out one person only, tap the ✕ beside their name.',
      },
      {
        q: 'What happens when someone leaves?',
        a: 'What they added stays in the space, and to-dos they were given go back to the owner. Nothing from the rest of their MyConfía was ever in there.',
      },
      {
        q: 'Can I ask questions about a space shared with me?',
        a: 'Yes, in the box at the top of that space. The answer comes from that space only and counts as one of your questions. Your own chat on Home, and a Claude or ChatGPT you connected, answer from your own things and don’t look into spaces of other people.',
      },
    ],
  },
  {
    title: 'Private spaces',
    items: [
      {
        q: 'What is a Private space?',
        a: 'A space no AI ever reads. Nothing in it is sent to our AI providers, and a Claude or ChatGPT you connected can’t see it. It is still saved on our server, encrypted, so you have it on all your devices. Open the space and tap the lock at the top to choose Smart or Private.',
      },
      {
        q: 'What works differently in it?',
        a: 'What you write is filed by simple rules: “buy milk, eggs tomorrow at 6” still becomes to-dos with a date, but longer messages are kept as one note. A question finds the things that have its words, instead of an answer written for you. There is no voice, no meeting recording and no file reading, because an AI does those.',
      },
      {
        q: 'How do I add to it from Home?',
        a: 'Start with “@” and its name, or pick the space with the @ button first. If you just type something on Home, AI reads it to work out where it belongs, even if it ends up being about something private.',
      },
      {
        q: 'What if I change my mind?',
        a: 'Making a space Private stops everything from then on; what an AI read before can’t be un-read. Making it Smart again, or moving a note from it to a Smart space, lets AI read it. When you delete a Private space you choose: delete everything in it, or move it to Others, where AI may read it.',
      },
      {
        q: 'Can I keep something only on my phone?',
        a: 'Yes. At the foot of Spaces, under “Only on this phone”, make a space there. Notes and to-dos in it never leave the phone: not to our server, not to an AI, not to a connected app. You can add, tick, change and search them, with or without internet. It has no reminders, no questions and answers, and isn’t on your other devices.',
      },
      {
        q: 'What if I lose that phone?',
        a: 'Then what is only on it is gone, and we can’t bring it back. The same happens if you remove the app or clear its data. Tap “Backup” next to “Only on this phone” to make one file with everything in those spaces, locked with a password you choose, and keep it somewhere else. The same button puts a backup back. Without its password nobody can open the file. Signing out keeps these spaces for you; deleting your account deletes them.',
      },
    ],
  },
  {
    title: 'Plans and paying',
    items: [
      {
        q: 'What is always free?',
        a: 'Adding notes, to-dos and list items by hand, reminders, search, look-up answers, and downloading or deleting your data. If a plan ends, nothing you saved is deleted.',
      },
      {
        q: 'How do I pay, change or cancel?',
        a: 'When plans are on sale, You → Plan shows Pro and Max, monthly or yearly, paid by UPI or card through Razorpay. Your plan comes on when the payment is confirmed, and the message you were sending is sent. Moving up turns what is left of your old plan into free days; moving down waits until your paid time ends. “Cancel plan” at the foot of that page stops all payments, and you keep the plan until the date it shows. In the phone app you see your plan but can’t pay there.',
      },
      {
        q: 'My renewal didn’t go through.',
        a: 'Your bank tries again over the next three days and your plan stays on. If it still fails you go back to Free, with everything you saved intact, and you can pay again in You → Plan.',
      },
    ],
  },
  {
    title: 'When something is off',
    items: [
      {
        q: 'It says “the AI has hit its usage limit”.',
        a: 'The app runs on shared free AI allowances, and sometimes they run out for a while. Nothing was saved or answered, and your text is back in the box - send it again in a little while.',
      },
      {
        q: 'It says I’ve used my AI allowance.',
        a: 'Things that use AI count towards an allowance: smart notes, questions, recordings and reading a document. In early access it is 10 notes, 3 questions and 12 voice recordings a day, and starts over tomorrow morning. Once plans are on it is one monthly amount: You → Plan shows how much is used and when it starts over. You can keep what you typed as a plain note, or wait. A question that is a simple look-up (“When is Mom’s birthday?”, “What’s overdue?”, “What’s on my grocery list?”) needs no AI and never counts. To-dos and list items you add by hand never count, so you can always keep adding those.',
      },
      {
        q: 'Are the answers always right?',
        a: 'No. They’re written by an AI from your notes and can be incomplete or wrong. Check the source chip under an answer, and double-check anything important against the original note.',
      },
      {
        q: 'My connection dropped while I was saving something.',
        a: 'It isn’t lost, and it isn’t saved twice. Your message stays on the screen with “Saving…” under it, and the saved note appears there as soon as it is done. If you have moved to another screen, a short “Saved” message tells you.',
      },
      {
        q: 'I’m offline.',
        a: 'The app opens with a copy of your notes, to-dos, lists and people. You can add, edit and tick things, and write in the box. All of it stays on this phone and is sent by itself, once, when you are back online; “tomorrow” counts from the day you wrote it. A simple question (“what’s due today?”) is answered from the copy, without AI. Deleting, new lists and spaces, recordings, documents and shared spaces need a connection.',
      },
      {
        q: 'It says “1 change needs you”.',
        a: 'Something you did offline couldn’t just be saved. Mostly the same thing was changed on another device meanwhile: tap the line to see both versions, and choose which one stays. Nothing is overwritten or dropped without asking you.',
      },
      {
        q: 'Is the copy on my phone safe?',
        a: 'It is encrypted, and it goes when you sign out. What is still waiting to be sent stays, encrypted, until you sign in here again. App lock adds a PIN on top. On a device other people use, sign out when you are done.',
      },
      {
        q: 'How do I report a problem or give feedback?',
        a: 'Tap the flag under any reply to report that reply, or use “Send feedback” on You, under “The app” (it is at the foot of this page too). To tell us how it’s going, use “Rate MyConfía” (or the little card that appears after you’ve logged a few notes). We read everything. Please don’t include private details from your notes - the app never attaches your note text unless you tick the box to include a reply.',
      },
      {
        q: 'My question got “That looks like a question”.',
        a: 'You asked it in the box on the to-dos page, which only saves. Ask it on the Home tab instead.',
      },
    ],
  },
  {
    title: 'Privacy and your data',
    items: [
      {
        q: 'Who can read my notes?',
        a: 'Only you. Notes are encrypted before they are stored. Names you have saved, phone numbers and email addresses are swapped for stand-ins before text goes to an AI (Settings → App lock and data → Names hidden from AI). Except for what is in a Private space, the text is sent to AI providers to work out what a note means and to answer questions (NVIDIA, Groq and Cohere), for that processing only. MyConfía never uses your notes to train AI models, never sells them and never uses them for advertising. Each provider handles the text under its own privacy terms (Groq, for one, states that it does not train on customer data), so check theirs if you want the detail.',
      },
      {
        q: 'What can’t be hidden from AI?',
        a: 'A name you haven’t saved under People or added to your list, and whatever is in a recording, a picture or a scanned document, because it has to be read first. For something no AI should ever see, use a Private space, or “Just keep it locked” for a document.',
      },
      {
        q: 'What does app lock do?',
        a: 'It asks for a PIN (or your fingerprint or face, if you turn that on) when you open the app or come back after a short break. It is set per device and doesn’t change your account password.',
      },
      {
        q: 'Can I download or delete my data?',
        a: 'Yes. Settings → App lock and data → “Download my data” gives you every note, task, space and person as a file. Settings → Account → “Delete account” permanently removes your account and everything in it.',
      },
    ],
  },
]

function Question({ q, a }: { q: string; a: string }) {
  return (
    <details className="group border-b border-border last:border-b-0">
      <summary className="pressable flex cursor-pointer list-none items-center gap-3 px-4 py-3.5 text-[0.9375rem] font-medium [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">{q}</span>
        <ChevronDown size={18} strokeWidth={2} className="flex-shrink-0 text-text-faint transition-transform group-open:rotate-180" />
      </summary>
      <p className="px-4 pb-4 text-[0.9375rem] leading-relaxed" style={{ color: 'color-mix(in srgb, var(--sb-text) 88%, var(--sb-bg-card))' }}>{a}</p>
    </details>
  )
}

export default function HelpPage() {
  const { startTour } = useTour()
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  return (
    <div>
      <PageHeader backTo="/you" backLabel="You" title="Help & FAQ" />

      <ListGroup>
        <ListRow icon={Compass} label="Take the tour again" chevron onClick={() => startTour()} />
        <InstallSettings />
      </ListGroup>

      {SECTIONS.map((section) => (
        <section key={section.title} className="mb-6">
          <h2 className="mb-2 px-1 text-[0.875rem] font-semibold text-text-muted">{section.title}</h2>
          <div className="overflow-hidden rounded-2xl border border-border bg-bg-card">
            {section.items.map((item) => (
              <Question key={item.q} {...item} />
            ))}
          </div>
        </section>
      ))}

      <ListGroup title="Still stuck?" footer="Reports go straight to us - we read every one.">
        <ListRow icon={Smile} label="Send feedback" detail="Rate the app or report a problem" chevron onClick={() => setFeedbackOpen(true)} />
      </ListGroup>
      {feedbackOpen && <FeedbackMenu onClose={() => setFeedbackOpen(false)} />}
    </div>
  )
}
