# Contributing to Homecoming

Thanks for helping. Homecoming texts a dental practice's patients in the practice's name. Changes that keep it fair (every patient asked the same way), careful (texts only with consent, nothing about treatment) and simple to run are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install from npm: Homecoming uses only what comes with Node.

```bash
npm run dev     # the dashboard at http://localhost:8080
npm test        # review requests, recall, replies, imports and the API
npm run build   # after changing src/, copy it into the demo
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the dashboard, the visits API and Twilio's texts. |
| `src/core.js` | Patients, visits, openings, review requests, recall texts, replies, the monthly report and the dashboard's routes. |
| `src/send.js` | Sending texts through Twilio and email through your mail server. |
| `src/sim.js` | A made-up dental practice, for the demo and the tests. |
| `site/app/` | The dashboard. Also the demo. |
| `test/` | Tests using Node's built-in test runner. |

## Guidelines

- **Every patient gets the same review request.** No filtering out unhappy patients, and no rewards for reviews.
- **Texts only with a yes**, and never about treatment. STOP ends them.
- **Patients book, the practice confirms.** Homecoming never changes the practice's own schedule.
- **No dependencies.** Homecoming uses only Node.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
