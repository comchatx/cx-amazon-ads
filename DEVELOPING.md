# Developing cx-amazon-ads

## Install

```bash
pi install npm:@comchatx/cx-amazon-ads
```

## What a change of an ad looks like

`extensions/changes.ts` answers cx-sources' `cx-sources:change-readers:v1` (its `DEVELOPING.md` says how the record is kept). The shapes are Amazon's specifications of 2026-12: Sponsored Products v3, Brands v3 and v4, Display, Ads API v1 and Change History.

- An ad's change is in force when Amazon answers it, so a line is `sent` only where no answer came.
- The shop, the names and the values before are asked in one round after the change, then hourly for a day while something is missing. Display has no history, and Brands' older product targets no list by number.
- A number of 16 digits or more, where Amazon's older calls write it bare, loses its last digits when it is read; such a thing then keeps its number for a name.
- Left out: DSP, reports, and what is sent as a file.
