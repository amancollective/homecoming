<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/homecoming-logo-on-dark.svg">
    <img src="assets/brand/homecoming-logo.svg" alt="Homecoming" width="260">
  </picture>
</p>

<p align="center"><b>Reviews and recall for independent dental practices.</b><br>Homecoming asks every patient for a Google review after their visit, texts them when they're due back with two open times they can book by replying 1 or 2, sends any other reply to your office manager, and shows you every month how the practice is growing. You host it.</p>

<p align="center">
  <a href="https://amancollective.github.io/homecoming/app/"><b>Try the demo</b></a> ·
  <a href="#install-it">Install it</a> ·
  <a href="#getting-visits-in">Getting visits in</a> ·
  <a href="#fair-and-careful">Fair and careful</a>
</p>

![Homecoming's Today page for a made-up dental practice in December: 17 new Google reviews, rated 4.9, 4 recalls booked by text, 2 new patients and 9 review requests sent. Grace Kim booked her check-up for Thursday December 17 at 2:30 PM by text, and Maya Rivera left a note for the office manager.](docs/example.png)

## What it does

Your patients are happy, but they don't think to review you, and recall patients drift. Nobody at the desk has time to chase either. Homecoming does it:

1. **Review requests after visits.** A few hours after each visit (3 by default), during the day, one text: "Hi Maya, thanks for coming in to Brightside Dental today. If you have a minute, we'd love a Google review: (your link). If anything could have gone better, just reply to this text and it goes straight to Carla, our office manager." Each patient is asked at most once a year (you choose).
2. **Recall by text.** On the day a patient is due back, a text offers your next two open hygiene times: "Reply 1 for Tue 9:30 AM or 2 for Thu 4 PM, or call us." They reply 1 or 2 and get a confirmation. The booking shows on **Today** for the front desk to add to your schedule. Patients who don't reply get one more text a week later (you choose), then go on a list to call.
3. **Openings.** You add the open times in your hygiene schedule that patients may book by text. Each recall text offers the next two free ones, and no two patients are offered the same time at once. Without openings, the text asks them to reply or call.
4. **Replies go to your office manager.** Anything a patient replies that isn't a booking, a review request reply included, lands in **Messages** and is emailed to your office manager.
5. **One monthly report.** New Google reviews (the change in your review count), rating, review requests sent, recall texts, recalls booked by text, new patients and replies. Print it or save it as a PDF.

**Tested how.** Review request timing, quiet hours and the once-a-year limit, recall texts and follow-ups, booking by reply (including a time someone else took), the call list, a visit closing a recall, replies to the office manager, STOP and START, patient and visit imports, the visits API and its key, the monthly report and Twilio's signatures are tested in [test/](test/), with texts and email captured instead of sent. **It hasn't been run against a real Twilio account or practice software export yet.** Import a few patients and text yourself first, and please [open an issue](https://github.com/amancollective/homecoming/issues) with what you find.

[Try the demo](https://amancollective.github.io/homecoming/app/). It runs the real code in your browser, with a made-up practice and patients. Mark Grace's booking as on the schedule, open Maya's texts, or look at the monthly report. Nothing is sent.

## Install it

You need [Node.js](https://nodejs.org) 22 or newer. Homecoming has no other dependencies.

```bash
git clone https://github.com/amancollective/homecoming.git
cd homecoming
npm start
```

Open [http://localhost:8080](http://localhost:8080). Without a password, the dashboard only answers on that computer.

**On Render:** fork this repository, then in [Render](https://render.com) choose **New**, then **Blueprint**, and pick your fork. Set `HOMECOMING_PUBLIC_URL` to the address Render gives you (or your own domain). Your data is kept on a disk, which needs one of Render's paid plans. Sign in with the `HOMECOMING_PASSWORD` that Render made for you, under **Environment**.

**With Docker:**

```bash
docker build -t homecoming .
docker run -d -p 8080:8080 -v homecoming-data:/data \
  -e HOMECOMING_PASSWORD='choose-a-long-password' \
  -e HOMECOMING_PUBLIC_URL='https://recall.yourpractice.com' \
  homecoming
```

It must be reachable on `https` from the internet for Twilio to deliver replies.

**Texts** go through your own [Twilio](https://www.twilio.com) number. Under **Settings**, enter your account SID, auth token and number, and in Twilio set the number's **A message comes in** webhook to `https://<your Homecoming>/twilio/sms`. Homecoming checks Twilio's signature on every request. Register the number for business texting (A2P 10DLC, or verify a toll-free number) first, or carriers may block your texts.

## Getting visits in

Homecoming doesn't connect directly to any practice management system yet. Visits get in three ways:

- **A CSV of patients** (once, then now and then) under **Patients**, with name, mobile, email, last visit, recall due date and a texts or SMS consent column. Most practice software can export this.
- **The visits API.** Your practice software, an automation tool such as Zapier, or a small script can send each finished visit:

  ```bash
  curl https://<your Homecoming>/api/v1/visits \
    -H "Authorization: Bearer <your API key, under Settings>" \
    -H "Content-Type: application/json" \
    -d '{"name":"Maya Rivera","mobile":"212 555 0101","at":"2026-12-16T14:30:00Z","provider":"Dr. Patel","texts":"yes"}'
  ```

  Send `{"visits": [...]}` for many at once. Add `recallDue` if your software sets the recall date; otherwise it's six months on (you choose).
- **By hand**, on a patient's page.

## Fair and careful

- **Every patient, the same request.** Google's policy doesn't allow review requests that filter out unhappy patients ("review gating") or offer anything in return, so there's no setting for either. Unhappy patients can reply privately, and they still get the review link.
- **Texts only with a yes.** Only patients marked as agreeing (a `yes` in your import's texts column, or ticked by you) are texted. STOP ends texts and START brings them back.
- **Nothing about treatment.** Texts say thanks for coming in, that they're due for their check-up, and when they're booked. They never mention a diagnosis or treatment.
- **Patient data.** Homecoming keeps names, mobile numbers, emails, visit and recall dates, and the texts. Your Twilio token, mail password and Google key are encrypted. It isn't certified for HIPAA or anything else; whether your setup fits your obligations depends on where you host it, your agreements with Twilio and your mail provider, and how you work. Keep the data folder private and backed up.
- **What it doesn't do:** change your practice software's schedule (the front desk adds texted bookings), send email or postcards to patients, or answer reviews.

## Settings

| Setting | What it does |
| --- | --- |
| `HOMECOMING_PASSWORD` | Your dashboard password. Needed on any server. |
| `HOMECOMING_PUBLIC_URL` | The `https` address of Homecoming. Needed for Twilio. |
| `HOMECOMING_SECRET` | Optional. Encrypts your Twilio token, mail password and Google key, and signs sign-ins. Without it Homecoming makes one and keeps it in the data folder. |
| `HOMECOMING_DATA_DIR` | Where everything is kept. Default `./data`. |
| `HOMECOMING_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

Your practice, review link, timing, recall rules, quiet hours, office manager, Google Place ID and Places API key (to read your review count daily), Twilio and email are set in the dashboard.

## Making changes

```bash
npm test        # review requests, recall, replies, imports and the API
npm run build   # copy src/ into the demo after you change it
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Want help?

Homecoming is made by **Aman Dudeja**. If you'd like it set up for your practice, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Homecoming is released under the [GNU Affero General Public Licence, version 3](LICENSE). If you offer a changed version to others as a service, you must share your changes under the same licence.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The demo's practice, patients and figures are made up. Google and Twilio are trademarks of their owners; Homecoming isn't made by either or connected with them. The Homecoming name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
