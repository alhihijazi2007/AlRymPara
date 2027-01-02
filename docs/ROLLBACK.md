# AL-RYM PARA — Production Rollback & Recovery Procedure

## 1. Instant Vercel Rollback (Fastest — ~5 seconds, zero rebuild)
Known verified rollback candidate deployments on Vercel (`al-rym-para`):
- Current production: `dpl_AuMgygdnqJ9WY9kFmxkbbPgWkFEn` (commit `fa594dc`)
- Previous verified: `dpl_6VfGxTroKxnBpJsi44R1icLiLUk4` (commit `8f63cad`)

**Via Vercel Dashboard:**
1. Open **Vercel → `al-rym-para` → Deployments**.
2. Find the last known-good **`READY`** deployment (marked rollback candidate).
3. Click **`...` → Instant Rollback**.

**Via CLI:**
```powershell
vercel rollback dpl_6VfGxTroKxnBpJsi44R1icLiLUk4
```

## 2. Git Rollback (Code Revert — safe non-destructive)
```powershell
git log --oneline -n 10
git revert <bad_commit_sha>
git push origin main
```
Vercel automatically builds and promotes the reverted commit.

## 3. Local Store Backup & Restore (`data/store.json`)
- **Create verified backup:** `npm.cmd run backup` (writes SHA-256 verified snapshot to gitignored `backups/`).
- **Restore a backup:** `node scripts/backup.mjs restore backups/<filename>.json`.
- **Production DB note:** When Supabase Postgres is connected later, enable daily automated PITR backups in Supabase Dashboard.
