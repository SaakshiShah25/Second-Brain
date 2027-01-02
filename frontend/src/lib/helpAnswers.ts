// You > Help. People come here with one thing in mind and look for its words; nobody reads a manual. So: only what is really asked, the
// most asked first, each answered in a breath (tests/helpAnswers.test.ts keeps it that way). What belongs to one screen is said there.
// When a feature changes, change its answer here in the same commit.
export const MOST_QUESTIONS = 12
export const MOST_WORDS = 35

export const HELP: { title: string; items: { q: string; a: string }[] }[] = [
  {
    title: 'Everyday',
    items: [
      { q: 'What can I type or say?', a: 'Anything you want to remember or do. “Call Rohan Friday at 5” becomes a to-do with a reminder. A longer thought becomes a note.' },
      { q: 'How do I find something again?', a: 'Ask on Home: “what’s overdue?”, “what did I note about pricing?” Tap what shows under the answer to open it. AI can be wrong, so that is also how you check it.' },
      { q: 'It went to the wrong space. Can I fix it?', a: 'Yes. Under the reply, tap the pencil to move it, or Undo to take it back. Later, open the note or to-do and change its space there.' },
      { q: 'How do I share a space?', a: 'Open the space, then ••• → Share, and send the link. You choose who can change things and who can only look.' },
    ],
  },
  {
    title: 'Reminders',
    items: [
      { q: 'How do I set a reminder?', a: 'Say when: “tomorrow at 5pm”, “every Monday”. Or tap a to-do and choose the day and time.' },
      { q: 'Why didn’t my reminder arrive?', a: 'Open You → Settings → Notifications. Switch them on for this device and tap “Send a test”. If it says Blocked, allow MyConfía in your phone’s settings.' },
    ],
  },
  {
    title: 'Privacy',
    items: [
      { q: 'Who can read my notes?', a: 'Only you, and they are kept encrypted. To answer you, text goes to AI providers (NVIDIA, Groq and Cohere) under their own terms. We never sell it, show ads or train AI with it.' },
      { q: 'Can I keep something away from AI?', a: 'Yes. Open a space, then ••• → Privacy → Private. No AI reads what is in it. You can still find things there by their words.' },
      { q: 'Can I download or delete everything?', a: 'Yes. In You → Settings: “Download my data” is under App lock and data, and “Delete account” is under Account.' },
    ],
  },
  {
    title: 'Good to know',
    items: [
      { q: 'What is free?', a: 'Adding things by hand, reminders, search and your downloads. Smart notes, questions and recordings have an allowance; You → Plan shows what is left.' },
      { q: 'It says the AI has hit its limit. Now what?', a: 'Nothing is lost: your words are back in the box. Save them as a plain note, or send them again a little later.' },
      { q: 'Does it work without internet?', a: 'Yes. You can read, add and tick things; they are sent when you are back online. Recordings and AI answers wait for a connection.' },
    ],
  },
]
