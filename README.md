# S3 Key Rotator

Rotate the AWS access key and secret key on many S3 Sources and Destinations, across many Worker Groups, in one step.

## Summary

S3 Key Rotator is a Cribl app for rotating AWS keys. It shows every access key your S3 Sources and Destinations use, across every Stream Worker Group, and walks you through replacing one: choose where, enter the new key, review, update. It handles Sources and Destinations that hold their own keys and those that take their keys from a stored secret. It can then commit and deploy the affected Worker Groups for you.

## What This App Does

* Primary purpose: replace the access key and secret key used by S3 Sources and Destinations in bulk.
* Key capabilities:
  * One list of every access key in use, with how many Sources and Destinations use it, in which Worker Groups, and which secrets store it. A **Used by** filter switches between the keys of Sources and the keys of Destinations.
  * A **Rotate** button on each key that opens a four-step guide: Choose where, Enter the new key, Review and update, Deploy.
  * Everything that uses the key is selected for you. Untick anything that should keep the old key.
  * A review step that names every Source, Destination and secret about to be overwritten, before anything is changed.
  * Stored secrets are updated as well: a secret is written once, however many Sources and Destinations use it.
  * Keys are saved the way Cribl expects them for each type: in an S3 Destination, a key with special characters such as `/` or `+`, which most AWS secret keys have, is enclosed in single quotes. A Source takes the key as plain text.
  * Optionally commit and deploy the affected Worker Groups, with a per-Worker-Group result.
  * A deploy screen like Cribl's own: per Worker Group, the uncommitted files with a tick for each and a diff on request, the commits already waiting to be deployed, and a choice of **Commit & deploy**, **Commit only**, or **Skip**.
* Intended users: Cribl admins and platform owners.
* Works with: Cribl Stream Worker Groups (Cribl.Cloud, hybrid, and on-prem distributed deployments).

Source types covered: Amazon S3 (`s3`), Amazon S3 Inventory (`s3_inventory`), and Amazon Security Lake (`security_lake`).

Destination types covered: Amazon S3 (`s3`), Amazon S3 data lake (`dl_s3`), and Amazon Security Lake (`security_lake`).

## When To Use This App

* An AWS access key is being rotated and the same key is configured on many S3 Sources or Destinations.
* The same Sources and Destinations, or the same secret, exist in several Worker Groups and each would otherwise be edited by hand.
* You want to see which S3 Sources and Destinations still use a given access key.

## Before You Install

* Required Cribl product or deployment type: Cribl Stream in distributed mode, with at least one Worker Group.
* Required permissions or roles: an admin installs the app and shares it. The app uses only the API paths listed under Permissions.
* Required external systems or APIs: none.
* Known limits or prerequisites:
  * Sources and Destinations using **Manual** authentication are updated directly. A Destination whose access key is set by a JavaScript expression, for example `C.Secret(...)`, and anything whose key is bound to a variable, is listed but left as it is.
  * Sources and Destinations using **Secret** authentication are updated by changing the secret they point to. The secret must be an API key pair stored in the Worker Group. Secrets shared from a global secret folder or an external secret store are listed but can't be changed.
  * Sources and Destinations using **Auto** authentication (IAM role) are listed but can't be rotated, because Cribl holds no keys for them.
  * S3 Collectors, other AWS Sources and Destinations (such as SQS and Kinesis), Edge Fleets, and Sources and Destinations inside Packs are not covered.

## Installation

### Install From Marketplace or URL
1. Go to Apps in your Cribl environment.
2. Choose the Marketplace or import from URL option.
3. Review the app details and the permissions it requests, then complete installation.

### If The App Is Not Yet In The Cribl Marketplace
1. Get the `.tgz` app package for the version you want.
2. In Cribl, go to Apps and choose import from file.
3. Upload the `.tgz` file, review the app details, and complete installation.

## Configuration

There is nothing to configure. The app keeps no settings.

## How To Use

### Typical Workflow
1. Open the app. It reads every Worker Group and lists the access keys its S3 Sources use. Use **Used by** to switch to the keys of Destinations, or to see both. Type in the filter to find a key by the key itself, a Source or Destination, a bucket or queue, or a Worker Group.

   ![The list of access keys, with the Destinations that can't be rotated shown below it](static/screenshots/01-access-keys.png)

2. Select **Rotate** on the key you are replacing.
3. **Choose where.** Everything that uses the key is listed and already selected: Sources, Destinations and secrets, whichever of them the list was showing. Untick anything that should keep the old key, then select **Next**.

   ![Step 1, Choose where: every Destination that uses the key, already selected](static/screenshots/02-choose-where.png)

4. **Enter the new key.** Type the new access key and secret key as AWS shows them, without quotes, then select **Next**. Nothing has been changed yet.

   ![Step 2, Enter the new key: the new access key and secret key fields](static/screenshots/03-enter-new-key.png)

5. **Review and update.** Check the old key, the new key, and the list of everything that will be overwritten, grouped by Worker Group. Select **Update** to save the new keys. Anything that fails is listed with its error, and **Retry failed** tries those again.

   ![Step 3, Review and update: the old and new key and everything that will be overwritten](static/screenshots/04-review-and-update.png)

   ![Step 3 after the update: the new keys are saved and waiting to be deployed](static/screenshots/05-updated.png)

6. **Deploy.** Each Worker Group shows its files to commit, with only the files holding the new keys ticked, and any commits already waiting to be deployed. Choose **Commit & deploy**, **Commit only**, or **Skip** for each Worker Group, then select the button at the bottom. **Finish without deploying** leaves it for later.

   ![Step 4, Deploy: the files to commit for a Worker Group, the diff of one of them, and the choice to commit and deploy](static/screenshots/06-deploy.png)

**Cancel** leaves the guide at any point before the update without changing anything.

### If You Finish Without Deploying
The list of access keys shows a reminder naming the Worker Groups whose workers still use the old keys. Select **Commit & deploy** on the reminder, or commit and deploy from Cribl as usual.

### How Secrets Are Handled
* A key stored in a secret is listed like any other key. The **Stored in secrets** column names the secret.
* In **Choose where**, Sources and Destinations that take their keys from a secret appear as one row for the secret. Updating it changes the secret, not the Sources or Destinations.
* A secret passes its new keys to everything that uses it, including Collectors and Sources and Destinations of other types. Both **Choose where** and **Review and update** list everything that uses each secret.
* Several Sources and Destinations that share a secret result in one write to that secret.

### Sources And Destinations That Can't Be Rotated
Below the list of keys, a collapsed section names the Sources or Destinations the app can't change and gives the reason for each in the **Authentication** column.

### How Keys Are Written
* Amazon S3 and Amazon S3 data lake Destinations read the access key and secret key as a constant or a JavaScript expression, and Cribl asks for a value with special characters (like `/`) to be enclosed in quotes. For these, the app saves a key made only of letters, digits and underscores as it is, and any other key in single quotes.
* Sources, and Amazon Security Lake Destinations, take a key as plain text, where quotes would become part of the key. For these, the app saves the key exactly as it is, without quotes.
* Type keys without quotes. If you do type quotes around a key, they are dropped.
* A stored secret holds the key pair itself, so keys are saved to secrets without quotes.
* A Destination key that Cribl holds in quotes is listed without them, so the same key appears once however it was entered.
* This follows Cribl 4.21. If a later version changes how a type reads its keys, the app needs updating to match.

### What Commit & Deploy Does
* **Files.** Each Worker Group lists every uncommitted file with a tick. Only the files this rotation saved the new keys to are ticked: the Sources file (`inputs.yml`), the Destinations file (`outputs.yml`), the secrets file (`secrets.yml`), or several of them. Everything else is left uncommitted unless you tick it. **View diff** shows what a file's commit would contain, with secret values hidden.
* **Whole files.** Cribl commits whole files. If someone else has uncommitted changes in a ticked file, they are committed along with the new keys. The diff shows them.
* **Commits already waiting.** A deploy sends all of a Worker Group's committed configuration to its workers, including commits made by other people. A Worker Group that already has commits waiting is flagged, lists them (message, author, date), and starts on **Commit only**, so nothing of theirs goes live unless you choose **Commit & deploy**.
* **Commit only** commits the ticked files and deploys nothing. The reminder on the list of access keys stays until the Worker Group is deployed.
* **Skip** changes nothing in that Worker Group.
* Until a Worker Group is committed and deployed, its workers keep using the old keys.

## Permissions

The app runs in Strict mode: it can call only the API paths below, regardless of the signed-in user's own role.

### Cribl API Endpoints Used

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/v1/products/stream/groups` | List the Stream Worker Groups, and the version each one's workers run. |
| GET | `/api/v1/m/{group}/system/inputs` | Read a Worker Group's Sources to find the S3 ones. |
| GET | `/api/v1/m/{group}/system/inputs/{id}` | Re-read one Source immediately before changing it. |
| PATCH | `/api/v1/m/{group}/system/inputs/{id}` | Save the Source with the new access key and secret key. |
| GET | `/api/v1/m/{group}/system/outputs` | Read a Worker Group's Destinations to find the S3 ones. |
| GET | `/api/v1/m/{group}/system/outputs/{id}` | Re-read one Destination immediately before changing it. |
| PATCH | `/api/v1/m/{group}/system/outputs/{id}` | Save the Destination with the new access key and secret key. |
| GET | `/api/v1/m/{group}/system/secrets/{id}` | Read a secret that an S3 Source or Destination points to: its type and access key. |
| GET | `/api/v1/m/{group}/system/secrets/{id}/refs` | List what else uses that secret, to show before you confirm. |
| PATCH | `/api/v1/m/{group}/system/secrets/{id}` | Save the secret with the new access key and secret key. |
| GET | `/api/v1/m/{group}/version/status` | List the Worker Group's uncommitted files. |
| GET | `/api/v1/m/{group}/version/diff` | Show what each uncommitted file's commit would contain. |
| GET | `/api/v1/m/{group}/version` | List the commits that are already waiting to be deployed. |
| POST | `/api/v1/m/{group}/version/commit` | Commit the files you ticked. |
| GET | `/api/v1/master/groups/{group}/configVersion` | Find the version to deploy, and whether commits are already waiting. |
| PATCH | `/api/v1/master/groups/{group}/deploy` | Deploy the Worker Group. |

If a Worker Group can't be read, the app says which one and keeps working with the rest.

The Source and Destination reads return each one's whole configuration, of every type, and that can include its credentials. The app keeps only the display fields of the S3 ones, but anyone the app is shared with can make the same reads.

The two version control reads (`/version/diff` and `/version`) let anyone the app is shared with see the uncommitted changes and recent commit history of every Worker Group, not only its S3 Sources and Destinations.

## External API Access

The app makes no external calls. `proxies.yml` declares no domains.

## Data And Storage

* The app stores nothing. It uses no KV store keys and no browser storage.
* The new access key and secret key are held in memory only until you leave the **Review and update** step, and are sent only to the Cribl API.
* Secret keys already in Cribl are never shown or kept. The app keeps only the display fields of each Source and Destination, and the Cribl API does not return a secret's secret key.
* The app reads only the secrets that an S3 Source or Destination points to. It never requests the full list of secrets.

## Support

### Internal Only
This app is intended for internal use. Contact the person or team who installed it.

## Known Limitations

* One access key is rotated at a time. To replace several keys, run the guide once for each.
* Auto authentication can't be updated: Cribl holds no keys for those Sources and Destinations.
* A key set by a JavaScript expression or bound to a variable is not changed. Change what it reads from instead.
* Only secrets stored in the Worker Group can be changed. Secrets from a global secret folder or an external secret store (for example Vault) are read-only here.
* The whole Source, Destination or secret is saved on each update, because the Cribl API has no partial update. The app re-reads each one right before saving it to avoid overwriting a recent change, but a change made in the same instant can still be lost.
* The reminder that Worker Groups are waiting to be deployed lasts only while the app stays open. After a reload, commit and deploy from Cribl.
* Commits already waiting to be deployed are listed with their message, author and date, not their contents. Look in Cribl's version control for that.
* Waiting commits can't be held back one by one: a deploy sends all of them. Use **Commit only** and deploy later.
* Very long diffs are not shown. Cribl marks them as too big, and the app says so next to the file.
* An update or a deploy can't be undone from the app.

## Troubleshooting

### A Source Or Destination Is Missing From A Key
Open the **can't be rotated here** section below the list. The **Authentication** column gives the reason. Auto means there are no keys to change. A key set by an expression or bound to a variable is left as it is. For a secret it says what is wrong: the secret was not found, is not an API key pair, or is managed outside the Worker Group.

### An Update Failed
The error from Cribl is shown next to the Source, Destination or secret. "Not authorized (403)" means the app's permissions were not granted or the app was not shared with you. Fix the cause, then select **Retry failed**. The keys you entered are kept until you leave the step.

### A Worker Group Was Skipped During Commit & Deploy
Either you chose **Skip** for it, or there was nothing to do: none of the ticked files had uncommitted changes and its workers already run the newest commit, usually because someone else committed and deployed it.

### The List Of Keys Is Empty
The list starts on the keys of Sources. Switch **Used by** to Destinations. If it is still empty, none of the Worker Groups the app can read has an S3 Source or Destination of a covered type with keys stored in Cribl.

## Development

```bash
npm install
npm run dev
npm run package
```

* `src/pages/KeysPage.tsx` is the list of access keys. `src/pages/RotateFlow.tsx` is the four-step guide.
* `src/components/` holds the commit & deploy view, shared by the guide's last step and the reminder's dialog.
* `src/lib/destinations.ts` holds the update and commit & deploy logic for Sources, Destinations and secrets. `src/lib/keyValue.ts` holds how keys are read and written, and `src/lib/diffSecrets.ts` hides secret values in diffs. `src/api/cribl.ts` is the API client.
* `static/` holds the files served as they are: the favicon and the screenshots this README shows.
* `config/policies.yml` lists every API path the app calls. Add a path there whenever you add a call, and write it with `*` wildcards.
* The app is frontend-only: there are no backend endpoints or schedules.

## License

No license has been chosen for this app yet.

## App Metadata

| Field | Value |
|---|---|
| App Name | S3 Key Rotator |
| App ID | cc-visicore-s3-key-rotator |
| Version | 1.0.0 |
| Author | Andrew Hendrix - CriblPacks@VisiCoreTech.com |
| Support Model | internal-only |
| Support Label | Internal Only |
| Support Contact | The person or team who installed the app |
| License | Not set |
| Product Tags | stream |
| Category | Administration |
| Audience | admin, platform-owner |
| Availability | internal |
| Requires External Access | no |
| README Schema Version | 1.0 |
