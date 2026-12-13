export function buildReadme(info: {
  createdAt: string
  counts: Record<string, number>
  pictureCount: number
}): string {
  const rows = Object.entries(info.counts)
    .map(([k, v]) => `| ${k} | ${v} |`)
    .join('\n')

  return `# Backup of the accounts app

Created: ${info.createdAt}

This zip is a complete, self-describing copy of the data. You do not need the
app to read it: everything is in plain files.

## What is inside

| File / folder | What it is |
|---|---|
| \`README.md\` | This explanation. |
| \`manifest.json\` | Machine-readable list of every file with its size and SHA-256 fingerprint, the row count of every table, per-account debit and credit totals, and the list of pictures. Use it to check nothing is missing or changed. |
| \`data.json\` | All data in the app's own backup format (version 5). The app's "Restore" uses this file. |
| \`app_settings.json\` | App settings, e.g. the month the financial year starts (\`fy_start_month\`). |
| \`csv/*.csv\` | One spreadsheet-friendly file per table (UTF-8, opens in Excel / Google Sheets). |
| \`pictures/<account-id>/<id>.jpg\` | The picture files attached to accounts. |
| \`pictures/INDEX.csv\` | Which account each picture belongs to, its original file name, size and SHA-256. |

## Records in this backup

| Table | Rows |
|---|---|
${rows}
| picture files | ${info.pictureCount} |

## How the data fits together

- **folders**: groups that accounts are filed under (\`accounts.folder_id\`).
- **accounts**: the people / parties. Contact and identity details, a \`status\`, and a \`folder_id\`.
- **ledger_entries**: the permanent ledger. Each row belongs to an account (\`account_id\`) and has a \`debit\` and a \`credit\` amount, an \`entry_date\`, a \`detail\`, a \`reference\` and a \`page_no\`. \`source_table\`, \`source_page_id\` and \`source_entry_id\` point back to the daily / day-book entry it was transferred from.
- **daily_pages / daily_entries** and **daybook_pages / daybook_entries**: working pages (by \`work_date\`) and their entries, before they are transferred to the ledger. A page with \`is_transferred = true\` has already been moved into the ledger.
- **account_documents**: one row per picture: \`account_id\`, \`storage_path\` (the file's path inside \`pictures/\`), \`file_name\`, \`size_bytes\`, \`sort_order\`.

All ids are UUIDs. Dates are ISO dates (YYYY-MM-DD). Amounts are decimal numbers.
The balance of an account is derived from its debit and credit totals; the
per-account totals at the time of the backup are recorded in \`manifest.json\`
under \`totals.perAccount\` so they can be re-checked.

## How to check this backup

1. Open \`manifest.json\`. Under \`files\` every file has a \`sha256\`. Compute the SHA-256 of a file and compare.
2. Sum \`debit\` and \`credit\` in \`csv/ledger_entries.csv\` per \`account_id\` and compare with \`totals.perAccount\`.
3. Every row in \`csv/account_documents.csv\` should have a matching file at \`pictures/<storage_path>\`.

## If the app no longer exists

- Open the CSV files in any spreadsheet program, or give them (and this README) to a person or an AI assistant and ask them to rebuild the books from them.
- Pictures are ordinary JPEG files.
- Take care: these files contain personal and financial information (including ID numbers). Keep copies somewhere private.

## Notes from the owner

(Write anything future-you or an accountant should know here: what the accounts mean, how debit/credit is used, who to contact.)
`
}
