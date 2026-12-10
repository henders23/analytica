# Analytica

A shared close-reading space for a class. A tutor shares a short text; students highlight words, start comment threads and reply to each other live; at the end the tutor reveals their own annotated version.

- **Start page** `/` explains the idea and lets students join with a code.
- **Student area** `/join?code=XXXX`: no account, just a first name. Bubbles sit in both margins, joined to the words by a line. Language help and a glossary sit in the top bar.
- **Tutor area** `/tutor` (password): prepare texts (focus question, source, your notes, glossary), run a session (Think alone → Discuss → Reveal, timer, names hidden, follow me, spotlight, who hasn’t posted), download the comments as Markdown.
- **Projector view** `/projector?code=XXXX`: big text, names always hidden, spotlighted thread.

## How a session runs

1. **Think alone**: students write private notes on the text.
2. **Discuss**: everyone’s bubbles appear; students reply or start new threads. Selecting words that already have a thread suggests joining it.
3. **Reveal**: the tutor’s notes appear, marked “Class found this too” or “Nobody marked this”. Students switch between Class, Mine, Tutor and Tutor + class. Comments become read-only.

## Running it

```
npm install
TUTOR_PASSWORD=choose-one npm start   # http://localhost:3000
npm test
```

Set `TUTOR_PASSWORD` on Render (Environment). Sessions live in server memory. The tutor’s browser keeps a backup of each running session, so if the free Render instance restarts mid-class, reopening the tutor page restores it. Texts are saved in the tutor’s browser; use Download / Import to move them.

No AI, no accounts, no database. Node 20+ and the `ws` package only.
