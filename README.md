# Cloud Key Rotator

Replace the AWS and Azure keys that many Sources, Collectors and Destinations use, across many Worker Groups, in one step.

## Summary

Cloud Key Rotator is a Cribl app for rotating the keys that connect Cribl Stream to Amazon S3, Azure Blob Storage and Azure Event Hubs. It shows every key in use, across every Stream Worker Group, and walks you through replacing one: choose where, enter the new key, review, update. It handles keys held by a Source, Collector or Destination itself and keys held in a stored secret. It can then commit and deploy the affected Worker Groups for you.

## What This App Does

* Primary purpose: replace a key in bulk, everywhere Cribl uses it.
* In this app, a **key** is any of these:

  | Type | Used by | What identifies it in the list |
  |---|---|---|
  | AWS access key | Amazon S3 | The access key ID |
  | Event Hubs connection string | Azure Event Hubs | The namespace and the shared access policy |
  | Azure Storage connection string | Azure Blob Storage | The storage account |
  | Entra ID client secret | Azure Event Hubs and Azure Blob Storage | The application (client) ID |

* Key capabilities:
  * A homepage with a tile for each type of Source, Collector and Destination you use, laid out like Cribl's own, showing how many keys that type uses. Select a tile to see those keys.
  * For each key: what uses it, in which Worker Groups, and which secrets store it. **View all keys** lists every key in one place, with filters.
  * A **Rotate** button on each key that opens a four-step guide: Choose where, Enter the new key, Review and update, Deploy.
  * Everything known to use the key is selected for you. Untick anything that should keep the old key.
  * A review step that names every Source, Collector, Destination and secret about to be overwritten, before anything is changed.
  * Stored secrets are updated as well: a secret is written once, however many things use it.
  * Keys are saved the way Cribl expects them for each type.
  * Optionally commit and deploy the affected Worker Groups, with a per-Worker-Group result.
  * A deploy screen like Cribl's own: per Worker Group, the uncommitted files with a tick for each and a diff on request, the commits already waiting to be deployed, and a choice of **Commit & deploy**, **Commit only**, or **Skip**.
* Intended users: Cribl admins and platform owners.
* Works with: Cribl Stream Worker Groups (Cribl.Cloud, hybrid, and on-prem distributed deployments).

| | Amazon S3 | Azure Blob Storage | Azure Event Hubs |
|---|---|---|---|
| Sources | Amazon S3 (`s3`), Amazon S3 Inventory (`s3_inventory`), Amazon Security Lake (`security_lake`) | Azure Blob Storage (`azure_blob`), Azure VNet Flow Logs (`azure_vnet_flow_log`) | Azure Event Hubs (`eventhub`), Azure Event Hubs over AMQP (`eventhub_amqp`), including its checkpoint storage |
| Collectors | S3 (`s3`) | Azure Blob (`azure_blob`) | |
| Destinations | Amazon S3 (`s3`), Amazon S3 data lake (`dl_s3`), Amazon Security Lake (`security_lake`) | Azure Blob Storage (`azure_blob`) | Azure Event Hubs (`azure_eventhub`) |

## When To Use This App

* An AWS access key, an Event Hubs policy key, a storage account key or an Entra ID client secret is being rotated, and the same one is configured in many places.
* The same Sources, Collectors and Destinations, or the same secret, exist in several Worker Groups and each would otherwise be edited by hand.
* You want to see what still uses a given key.

## Before You Install

* Required Cribl product or deployment type: Cribl Stream in distributed mode, with at least one Worker Group.
* Required permissions or roles: an admin installs the app and shares it. The app uses only the API paths listed under Permissions.
* Required external systems or APIs: none.
* Known limits or prerequisites:
  * Anything using **Manual** authentication is updated directly. An S3 Destination or S3 Collector whose access key is set by a JavaScript expression, for example `C.Secret(...)`, and anything whose key is bound to a variable, is listed but left as it is.
  * Anything using **Secret** authentication is updated by changing the secret it points to. The secret must be stored in the Worker Group: an API key pair for AWS, a text secret for Azure. Secrets shared from a global secret folder or an external secret store are listed but can't be changed.
  * Anything using **Auto** (IAM role) or certificate authentication is listed but can't be rotated, because Cribl holds no key for it.
  * Other AWS and Azure Sources and Destinations (such as SQS, Kinesis and Azure Monitor Logs), other Collectors, Edge Fleets, and anything inside Packs are not covered.

## Installation

This app replaces S3 Key Rotator (`cc-visicore-s3-key-rotator`). It has a new app ID, so it installs next to the old app instead of upgrading it. Install this one, share it with the same people, then uninstall the old one. Neither app stores anything, so there is nothing to move.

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
1. Open the app. It reads every Worker Group and shows a tile for each type you use, with how many keys that type uses. Types you don't use are left out: tick **Show types not in use** to see them too, greyed out. To narrow the tiles, type in the search box: part of a type, a key, a Source, Collector or Destination, a bucket, queue, container or event hub, a secret, or a Worker Group.

   ![The homepage: a tile for each type of Source, Collector and Destination in use](static/screenshots/01-home.png)

2. Select a tile to see the keys that type uses, then select **Rotate** on the key you are replacing. **Used here by** names what uses the key on this tile. **Also used by** counts everything else that uses the same key: the rotation covers those too.

   ![The keys of one tile, with what can't be rotated shown below them](static/screenshots/02-keys.png)

   If you know the key but not where it is used, select **View all keys** on the homepage. It lists every key, with a filter and the **Used by** and **Type** choices.
3. **Choose where.** Everything known to use the key is listed and already selected: Sources, Collectors, Destinations and secrets, whichever tile you came from. Untick anything that should keep the old key, then select **Next**.

   ![Step 1, Choose where: everything that uses the key, already selected](static/screenshots/03-choose-where.png)

4. **Enter the new key.** Enter the new key as AWS or Azure shows it, without quotes, then select **Next**. Nothing has been changed yet. What you enter depends on the type:
   * AWS access key: the new access key and secret key.
   * Connection string: the whole string, as copied from Azure.
   * Client secret: the secret's **Value**, not its **Secret ID**.

   ![Step 2, Enter the new connection string](static/screenshots/04-enter-new-key.png)

5. **Review and update.** Check the old key, the new key, and the list of everything that will be overwritten, grouped by Worker Group. Select **Update** to save the new key. Anything that fails is listed with its error, and **Retry failed** tries those again.

   ![Step 3, Review and update: the old and new key and everything that will be overwritten](static/screenshots/05-review-and-update.png)

   ![Step 3 after the update: the new keys are saved and waiting to be deployed](static/screenshots/06-updated.png)

6. **Deploy.** Each Worker Group shows its files to commit, with only the files holding the new keys ticked, and any commits already waiting to be deployed. Choose **Commit & deploy**, **Commit only**, or **Skip** for each Worker Group, then select the button at the bottom. **Finish without deploying** leaves it for later.

   ![Step 4, Deploy: the files to commit for a Worker Group, the diff of one of them, and the choice to commit and deploy](static/screenshots/07-deploy.png)

**Cancel** leaves the guide at any point before the update without changing anything.

### If You Finish Without Deploying
The homepage and every list of keys show a reminder naming the Worker Groups whose workers still use the old keys. Select **Commit & deploy** on the reminder, or commit and deploy from Cribl as usual.

### How Secrets Are Handled
* A key stored in a secret is listed like any other key. The **Stored in secrets** column names the secret.
* In **Choose where**, everything that takes its key from a secret appears as one row for the secret. Updating it changes the secret, not what uses it.
* A secret passes its new key to everything that uses it, including types this app doesn't otherwise cover. Both **Choose where** and **Review and update** list what uses each secret. Cribl's own list of what uses a secret leaves out Collectors, so the app finds those itself.
* Several things that share a secret result in one write to that secret.

### Connection Strings Stored In Secrets
Cribl never returns what a text secret holds. When a connection string is in a secret, the app can't tell which policy or storage account key it contains:
* Such a key has its own row in the list, marked **policy unknown** or **Storage account unknown**, with the name of the secret.
* When you rotate a connection string, others that may be the same one are offered in **Choose where**, marked **Not confirmed to hold this key** and not selected. Select one only if you know it should get the new connection string.

This does not affect AWS keys, whose access key Cribl does return, or client secrets, which are identified by the client ID next to them.

### Primary And Secondary Keys
An Event Hubs policy and a storage account each have two keys that work at the same time. Both belong to one row in the list. If some items hold one and some the other, **Choose where** says so and marks them **Key 1 of 2** and **Key 2 of 2**. The app can tell that they differ, not which one is the primary.

A shared access signature is listed separately from its account's keys. It stops working when the account key that signed it is regenerated, and then needs a new signature of its own.

### What Can't Be Rotated
Below each list of keys, a collapsed section names what the app can't change and gives the reason for each in the **Authentication** column.

### How Keys Are Written
* S3 Collectors, and Amazon S3 and Amazon S3 data lake Destinations, read the access key and secret key as a constant or a JavaScript expression, and Cribl asks for a value with special characters (like `/`) to be enclosed in quotes. For these, the app saves a key made only of letters, digits and underscores as it is, and any other key in single quotes.
* Everything else takes a key as plain text, where quotes would become part of the key. For these, the app saves the key exactly as it is, without quotes.
* Type keys without quotes. If you do type quotes around a key, they are dropped.
* A stored secret holds the key itself, so keys are saved to secrets without quotes.
* A key that Cribl holds in quotes is listed without them, so the same key appears once however it was entered.
* This follows Cribl 4.21. If a later version changes how a type reads its keys, the app needs updating to match.

### What Commit & Deploy Does
* **Files.** Each Worker Group lists every uncommitted file with a tick. Only the files this rotation saved the new keys to are ticked: the Sources file (`inputs.yml`), the Collectors file (`jobs.yml`), the Destinations file (`outputs.yml`), the secrets file (`secrets.yml`), or several of them. Everything else is left uncommitted unless you tick it. **View diff** shows what a file's commit would contain, with secret values hidden.
* **Whole files.** Cribl commits whole files. If someone else has uncommitted changes in a ticked file, they are committed along with the new keys. The diff shows them.
* **Commits already waiting.** A deploy sends all of a Worker Group's committed configuration to its workers, including commits made by other people. A Worker Group that already has commits waiting is flagged, lists them (message, author, date), and starts on **Commit only**, so nothing of theirs goes live unless you choose **Commit & deploy**.
* **Commit only** commits the ticked files and deploys nothing. The reminder stays until the Worker Group is deployed.
* **Skip** changes nothing in that Worker Group.
* Until a Worker Group is committed and deployed, its workers keep using the old keys.

## Permissions

The app runs in Strict mode: it can call only the API paths below, regardless of the signed-in user's own role.

### Cribl API Endpoints Used

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/v1/products/stream/groups` | List the Stream Worker Groups, and the version each one's workers run. |
| GET | `/api/v1/m/{group}/system/inputs` | Read a Worker Group's Sources to find the covered ones. |
| GET | `/api/v1/m/{group}/system/inputs/{id}` | Re-read one Source immediately before changing it. |
| PATCH | `/api/v1/m/{group}/system/inputs/{id}` | Save the Source with the new key. |
| GET | `/api/v1/m/{group}/lib/jobs` | Read a Worker Group's Collectors, which Cribl saves as jobs, to find the covered ones. |
| GET | `/api/v1/m/{group}/lib/jobs/{id}` | Re-read one Collector immediately before changing it. |
| PATCH | `/api/v1/m/{group}/lib/jobs/{id}` | Save the Collector with the new key. No job is run. |
| GET | `/api/v1/m/{group}/system/outputs` | Read a Worker Group's Destinations to find the covered ones. |
| GET | `/api/v1/m/{group}/system/outputs/{id}` | Re-read one Destination immediately before changing it. |
| PATCH | `/api/v1/m/{group}/system/outputs/{id}` | Save the Destination with the new key. |
| GET | `/api/v1/m/{group}/system/secrets/{id}` | Read a secret that something covered points to: its type and, for a key pair, its access key. |
| GET | `/api/v1/m/{group}/system/secrets/{id}/refs` | List what else uses that secret, to show before you confirm. |
| PATCH | `/api/v1/m/{group}/system/secrets/{id}` | Save the secret with the new key. |
| GET | `/api/v1/m/{group}/version/status` | List the Worker Group's uncommitted files. |
| GET | `/api/v1/m/{group}/version/diff` | Show what each uncommitted file's commit would contain. |
| GET | `/api/v1/m/{group}/version` | List the commits that are already waiting to be deployed. |
| POST | `/api/v1/m/{group}/version/commit` | Commit the files you ticked. |
| GET | `/api/v1/master/groups/{group}/configVersion` | Find the version to deploy, and whether commits are already waiting. |
| PATCH | `/api/v1/master/groups/{group}/deploy` | Deploy the Worker Group. |

If a Worker Group can't be read, the app says which one and keeps working with the rest.

The Source, Collector and Destination reads return each one's whole configuration, of every type. That includes credentials in plain text, such as connection strings and client secrets. The app keeps only the display fields of the covered ones, but anyone the app is shared with can make the same reads. Share it only with people who may see those credentials.

The two version control reads (`/version/diff` and `/version`) let anyone the app is shared with see the uncommitted changes and recent commit history of every Worker Group, not only what this app covers.

## External API Access

The app makes no external calls. `proxies.yml` declares no domains.

## Data And Storage

* The app stores nothing. It uses no KV store keys and no browser storage.
* The new key is held in memory only until you leave the **Review and update** step, and is sent only to the Cribl API.
* The secret part of a key already in Cribl is never shown or kept. While loading, the app reads the namespace and policy, or the storage account, from each connection string and drops the rest. The Cribl API does not return the secret part of a stored secret.
* The app reads only the secrets that something covered points to. It never requests the full list of secrets.

## Support

### Community Built
This app is provided as a community contribution by VisiCore. It does not carry an official support commitment from Cribl. Open an issue in the [GitHub repository](https://github.com/Cribl-Community/cc-visicore-cloud-key-rotator) or email CriblPacks@VisiCoreTech.com.

## Known Limitations

* One key is rotated at a time. To replace several keys, run the guide once for each.
* Auto and certificate authentication can't be updated: Cribl holds no key for them.
* Only the key is replaced. The app does not change brokers, storage account names, tenant IDs or client IDs, and warns before saving a connection string for a different namespace or storage account.
* The app does not create or retire keys in AWS or Azure. Create the new one there first, and retire the old one after the workers have loaded the new configuration.
* A key set by a JavaScript expression or bound to a variable is not changed. Change what it reads from instead.
* Only secrets stored in the Worker Group can be changed. Secrets from a global secret folder or an external secret store (for example Vault) are read-only here.
* The whole Source, Collector, Destination or secret is saved on each update, because the Cribl API has no partial update. The app re-reads each one right before saving it to avoid overwriting a recent change, but a change made in the same instant can still be lost.
* The reminder that Worker Groups are waiting to be deployed lasts only while the app stays open. After a reload, commit and deploy from Cribl.
* Commits already waiting to be deployed are listed with their message, author and date, not their contents. Look in Cribl's version control for that.
* Waiting commits can't be held back one by one: a deploy sends all of them. Use **Commit only** and deploy later.
* Very long diffs are not shown. Cribl marks them as too big, and the app says so next to the file.
* An update or a deploy can't be undone from the app.

## Troubleshooting

### Something Is Missing From A Key
If it uses a connection string stored in a secret, look for that secret's own row in the list: see **Connection Strings Stored In Secrets**. Otherwise open the **can't be rotated here** section below the list. The **Authentication** column gives the reason. Auto and Certificate mean there is no key to change. A key set by an expression or bound to a variable is left as it is. For a secret it says what is wrong: the secret was not found, is of the wrong type, or is managed outside the Worker Group.

### An Update Failed
The error from Cribl is shown next to the Source, Collector, Destination or secret. "Not authorized (403)" means the app's permissions were not granted or the app was not shared with you. Fix the cause, then select **Retry failed**. The keys you entered are kept until you leave the step.

### A Worker Group Was Skipped During Commit & Deploy
Either you chose **Skip** for it, or there was nothing to do: none of the ticked files had uncommitted changes and its workers already run the newest commit, usually because someone else committed and deployed it.

### A Tile Is Missing, Or The List Of Keys Is Empty
The homepage shows only the types in use, unless **Show types not in use** is ticked. A missing or greyed-out tile means no Worker Group the app can read has anything of that type, or that the app doesn't cover it: see the table under **What This App Does**. A tile that says **can't be rotated** has items of that type, but none with a key the app can change: select it to see why. If **View all keys** is empty with **Used by** and **Type** set to All, none of the Worker Groups the app can read has anything of a covered type with a key stored in Cribl.

## Development

```bash
npm install
npm run dev
npm run package
```

* `src/pages/HomePage.tsx` is the page of tiles, `src/pages/KeysPage.tsx` the list of one tile's keys or of all keys, and `src/pages/RotateFlow.tsx` the four-step guide.
* `src/components/` holds the commit & deploy view, shared by the guide's last step and the reminder's dialog, and the alerts every page shows.
* `src/lib/destinations.ts` holds the update and commit & deploy logic. `src/lib/credentials.ts` holds which types are covered, where each keeps its key, and how a key is identified: add a type there, then its tile in `src/lib/tiles.ts`. `src/lib/keyValue.ts` holds how quoted keys are read and written, and `src/lib/diffSecrets.ts` hides secret values in diffs. `src/api/cribl.ts` is the API client.
* `static/` holds the files served as they are: the favicon and the screenshots this README shows.
* `config/policies.yml` lists every API path the app calls. Add a path there whenever you add a call, and write it with `*` wildcards.
* The app is frontend-only: there are no backend endpoints or schedules.

## License

This app is licensed under the [Apache License 2.0](https://github.com/Cribl-Community/cc-visicore-cloud-key-rotator/blob/main/LICENSE). Copyright 2026 VisiCore.

## App Metadata

| Field | Value |
|---|---|
| App Name | Cloud Key Rotator |
| App ID | cc-visicore-cloud-key-rotator |
| Version | 2.1.3 |
| Author | Andrew Hendrix - CriblPacks@VisiCoreTech.com |
| Support Model | community-built |
| Support Label | Community Built |
| Support Contact | CriblPacks@VisiCoreTech.com or GitHub issues |
| License | Apache-2.0 |
| License File | [Apache License 2.0](https://github.com/Cribl-Community/cc-visicore-cloud-key-rotator/blob/main/LICENSE) |
| Product Tags | stream |
| Category | Administration |
| Audience | admin, platform-owner |
| Availability | preview |
| Requires External Access | no |
| README Schema Version | 1.0 |
