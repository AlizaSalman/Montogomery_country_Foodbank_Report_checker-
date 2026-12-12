# Partner report checker

**Team:** _team name_
**Problem:** Sensitive records, track A (monthly partner reports)
**Built at:** Houston Claude Code Impact Lab, December 12, 2026

## In one line

Drop in the month's partner reports and see which ones look wrong and why, who hasn't reported, and which ZIP codes stand out for need.

It covers Montgomery County only. The food bank's 21 ZIP codes are built in, and partners with a site outside them are set aside, with a note saying so.

## Who it's for

The Programs Manager at the Montgomery County Food Bank. Today they check about 90 reports by eye each month before totals go out on the 8th, 10th and 15th. With this, they start from a short list with a plain reason for each flag.

## What it does

- **Check reports.** Highlights numbers that don't fit: swapped columns, extra zeros, groups that don't add up, blanks, reports sent twice, ZIP codes outside the service area and holiday dates. Where the other numbers show what was meant, it suggests a fix.
- **Who hasn't reported.** Compares what was owed with what came in, and drafts a reminder to copy.
- **Made-up numbers?** Looks for counts copied from last month or another partner, last month's counts scaled by one percentage, too many round numbers, and one person per household where children are listed. A match is a reason to ask, not proof.
- **Where help is needed.** Ranks ZIP codes by people served, how often the same people come back, and people per partner site. Counts each random key once a month.
- **Totals to send.** Saves the totals, the ZIP file for Houston and the flag list as CSV.

## How to try it

1. Download this repo and open `app/index.html` in a browser. There is nothing to install.
2. The sample November loads by itself. Choose a fix on a flagged report and watch the totals change.
3. Click "Add a made-up October to compare" to see the checks that need last month.
4. To use your own exports, drop the CSV files on the page, all at once or one at a time.

### With a staff login

`server/server.js` puts the same site behind a sign-in page. It needs [Node](https://nodejs.org) and nothing else.

1. Add an account: `node server/server.js add-user maria`. It prints a password once.
2. Start the site: `node server/server.js`, then open http://localhost:3000.
3. Remove someone with `node server/server.js remove-user maria`. They are signed out at once.

Decisions and next steps are shared by everyone signed in. They are saved in `private/decisions.json` (ignored by Git), with a log of who changed what and when. The owner roles are set in `server/server.js` (`ROLES`) from the food bank's brief.

## What's real and what's faked

**Works today:** everything listed above, on the sample files.

**Tested:** against the event's answer key of 15 planted problems. The first version caught 14. It missed a market dated on Thanksgiving, so we added a check for holidays and wrong-month dates after seeing the key. It also flags two reports that aren't in the key, P-079 and P-080, where households equal people but children are listed.

**Faked:** October. The sample has only November, so we invented `samples/practice_october_reports_MADE_UP.csv` and planted copied numbers in it. P-024 and P-044 did nothing wrong in the food bank's sample.

**Data:** all of it is invented. It comes from the Impact Lab repo and sits in `samples/`.

## How it works

Claude Code helped us write the rules, the page and the tests. The tool itself does not call Claude or any other service. Every check is a fixed rule in `app/engine.js`, so the same report always gets the same answer and staff can read why.

Privacy:

- Files are read inside the browser, and the page is blocked from sending data anywhere. Uploaded files are gone when the page closes. Only decisions are remembered, by report ID.
- A file with names, addresses, phone numbers, emails or Social Security numbers is refused before anything is shown. This check looks at column names and common patterns, so it is a safety net and not a guarantee.
- Counts of frequent visitors below 5 in a ZIP code are hidden, and no individual visitor is listed.

Login: passwords are stored scrambled in `private/users.json`, which Git ignores. Five wrong tries lock a username for 15 minutes, and a sign-in lasts 8 hours. The login protects the hosted site. This code and its invented sample data are public, so anyone can still open `app/index.html` from the repo, but no real report is ever in it.

A person decides every flag. Reports that must be fixed stay out of the totals until then, and nothing is written back to Airtable or Link2Feed.

## What the food bank would need to use this

- Each month, CSV exports of the Airtable reports, the people-by-ZIP table and the list of who owes a report.
- Optional: de-identified visits from Link2Feed, and the partner list.
- To share it with staff: a host that runs Node over HTTPS, with `HOST=0.0.0.0` and a disk that keeps `private/users.json`. GitHub Pages can't do this, because it has no login.
- A named staff owner, and an agreed list of what data the tool may see.
- A look at the limits at the top of `app/engine.js`. They are our guesses: for example, 8 people per household, or a 50% change from last month.

Limits to know about:

- Link2Feed reports have no ZIP codes in the sample, so the ZIP file covers form reports only.
- The sample visits cover 19 partners, so they are not county totals.
- The ranking only sees people who reached a pantry. It can't see need where nobody could.

## What we'd build next

- Compare each ZIP code with census figures on poverty and car access, to find need that visits don't show.
- Learn each partner's normal range once there are several months of reports.

## Team

- _Name, what you did_

## For whoever picks this up

- `app/engine.js` has the rules, `app/app.js` has the page and `server/server.js` has the login.
- Run the tests with `node --test tests/*.test.js`.
- After changing anything in `samples/`, run `node tests/build_sample.js`.
