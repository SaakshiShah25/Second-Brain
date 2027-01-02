// Standard Terms of Service + Privacy template, written specifically for
// what MyConfía actually does (a personal notes/CRM app that sends
// captured text to Groq, NVIDIA and Cohere, and stores it with Supabase - named honestly below
// rather than left as generic boilerplate). This is a reasonable starting
// point, not a substitute for a lawyer's review before any real public
// or commercial launch.

export const TERMS_LAST_UPDATED = 'December 31, 2026'

export const TERMS_TEXT = `
_Last updated: ${TERMS_LAST_UPDATED}_

## 1. Acceptance of Terms

By creating an account or using MyConfía ("the App"), you agree to these Terms of Service and the Privacy section below. If you don't agree, please don't use the App.

## 2. What the App Does

MyConfía lets you log notes and tasks - by typing or speaking - and later ask questions about what you've recorded. To do this, the App sends the text you enter (and transcripts of any voice recordings) to third-party AI services for processing, and stores your notes, tasks, and account data with a third-party database provider. These are named specifically in the Privacy section below.

## 3. Your Account

You're responsible for keeping your login credentials secure and for all activity under your account. Let us know if you believe your account has been accessed without your permission.

## 4. Your Content

You retain ownership of the notes, tasks, and other content you enter into the App ("Your Content"). You're solely responsible for Your Content, including making sure you have the right to record and store information about the people you log - for example, being mindful of your own local privacy obligations when noting personal details about someone else.

You grant us a limited license to process, store, and transmit Your Content solely to provide the App's features to you (extracting structured info, answering your questions, generating briefings, and similar). We don't use Your Content to train AI models or share it for advertising. The providers in Section 5 handle what they receive under their own terms.

## 5. Third-Party Services

The App relies on the following third parties to function. Using the App means Your Content (or parts of it) will be sent to them for processing:

- **Groq** - turns your voice into text, and processes your notes and questions to extract structured information and generate answers.
- **NVIDIA** - runs AI models that process your notes and questions, alongside Groq or when Groq is busy.
- **Google Gemini** - may read a document you ask us to read and file, on a paid plan of ours with Google.
- **Razorpay** - takes payments for paid plans. It sees your payment details; we never do.
- **Cohere** - generates semantic embeddings of your notes to power search.
- **Supabase** - hosts the database and authentication that stores your account and content.

Each operates under its own terms and privacy policy, which we encourage you to review.

## 6. Privacy

We collect the account information you provide at signup (email), the content you choose to log (notes, tasks, transcribed voice recordings), and, only if you explicitly opt in per note, your device's approximate location. We use this solely to operate the App's features for you - not for advertising, and not sold to third parties.

When a note mentions someone in your life, the App keeps a page for them: their name, which notes and to-dos involve them, and lasting details you wrote (such as their family, work or likes). Only you can see it, and you can edit or delete any of it.

**Please don't log anything you wouldn't want shared with our AI providers.** As described in Section 5, the content you enter is sent to Groq, NVIDIA and Cohere to extract information, answer your questions, and power search - this is necessary for the App to work, and applies to everything you log, not just what you mark as sensitive. Avoid typing into notes or questions things like government ID numbers, passwords, financial account details, or other highly sensitive information you wouldn't want processed by a third-party AI service.

**Names.** Unless you switch it off in Settings, the names of people you have saved, words you add yourself, phone numbers and email addresses are swapped for stand-ins (such as "Person3") before text goes to an AI provider, and swapped back in the answer. The list of stand-ins is stored encrypted, for your account only. This lowers what a provider learns; it does not make your text anonymous. A name you have not saved yet is sent as written, and so are other details in the text. Recordings, pictures and scanned documents are sent as they are, because what is in them isn't known until they have been read.

**Private spaces.** You can make a space Private. From then on nothing in it, and nothing you write or ask inside it, is sent to an AI provider or shown to an app you connected. It is stored encrypted on our server like everything else. What was sent to an AI provider before you made the space Private cannot be called back, and a message you write on Home without choosing the space first is read by an AI provider to work out where it belongs. Someone you share a Private space with sees what is in it.

**Emails.** If you switch on reminders by email or the daily brief by email, the wording and date of the to-dos in them are sent through our email provider, Resend, to the address you sign in with, and stay in your mailbox like any email. What is in a Private space is not written in them.

**On your device.** So that the App works without a connection, it keeps an encrypted copy of your notes, to-dos, lists and people in your browser or phone. Signing out deletes that copy. What you added offline and could not be sent yet stays there, encrypted, until you sign in on that device again. Spaces of the kind "On this phone" exist only on your device: we never receive them, cannot restore them, and they are lost if you lose the device, remove the App or clear its data without having made a backup.

**Documents are different.** Files you add under Documents are encrypted before they are stored and can be opened only from your account. For each file you choose. "Just keep it locked" means the file, its name and its details are never sent to any AI provider. "Read and file it" means the file's contents may be sent to an AI provider (Groq, or Google Gemini on a paid plan) once, to name it and find its dates, and its name and a short summary with ID numbers masked can then be used to answer your questions.

**Recorded meetings.** When you record a meeting, the sound is sent to Groq in short pieces to be turned into words, and is not stored on our server; your phone keeps each piece only until that is done. The words are stored encrypted, and sent to an AI provider once to write the summary. You can delete the transcript, or the whole meeting, at any time. **You are responsible for getting the agreement of everyone being recorded**, wherever the law asks for it.

**Apps you connect.** If you connect Claude or ChatGPT, you choose which spaces it may see and whether it may change anything. What it reads goes to the company behind it (Anthropic or OpenAI) and is handled under that company's terms, not ours. Settings lists what each app read or changed for the last 90 days, and lets you pause or disconnect it. Under You, My context shows exactly what these apps are told about you at the start, and lets you change it.

**Spaces you share.** People you invite into a space see everything in it, including what was there before they joined, and your name. You see their name and email; members see each other's names. They don't see the rest of your account. What someone adds to a space belongs to that space and stays there when they leave. Whoever asks a question in a shared space sends that space's notes to our AI providers, as with your own questions.

**Google.** If you connect Google Calendar, we read your events to show them in your calendar here, with where they are and who is coming. We do not store them, change them, or send them to an AI provider or to an app you connected. From Google Drive we can open only the files you pick. We keep their names, and fetch a file from your Drive when you open it. Our use of information received from Google follows the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including its Limited Use requirements. If you connect Gmail or allow Drive search, we can read, but never send, change or delete. We look only when you search, show you what was found, and do not store it or send it to an AI provider. When you save a result as a note or a to-do, that copy becomes your content here and is treated like anything else you write, including by our AI providers unless it is in a Private space. Disconnecting deletes our access.

**Slack.** The same applies if you connect Slack: we search what you yourself can see, only when you ask, and keep only what you save.

**Emails you forward.** If you turn on your forwarding address, emails you send to it pass through Resend, our email provider, and are filed as documents or notes. No AI reads one when it arrives; after that it is treated like any other note or document. Emails that you did not send yourself are dropped.

When you save a link, our server opens that page to read its title and picture. The site sees our server, not you.

You can request deletion of your account and associated data at any time, from Settings inside the App or, if you can't log in, from [/account-deletion](/account-deletion) - no login required.

## 7. Acceptable Use

You agree not to use the App to store or process content that is unlawful, infringes someone else's rights, or that you don't have a legitimate basis to record (for example, covertly recording someone in a context where consent is legally required).

## 8. Disclaimer of Warranties

The App is provided "as is" and "as available," without warranties of any kind. AI-generated summaries and answers may be inaccurate or incomplete - always verify anything important before relying on it.

## 9. Limitation of Liability

To the maximum extent permitted by law, we are not liable for any indirect, incidental, or consequential damages arising from your use of the App, including loss of data.

## 10. Changes to These Terms

We may update these Terms from time to time. Continuing to use the App after a change means you accept the updated Terms.

## 11. Termination

You may stop using the App and request account deletion at any time. We may suspend or terminate access for use that violates these Terms.

## 12. Contact

Questions about these Terms can be directed to the app's maintainer.
`
