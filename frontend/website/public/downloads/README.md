# App downloads

`skolar-bot.apk` is the universal Android release build of `mobile/skolar_app`
(one binary, every ABI, every role).

**The APK is gitignored on purpose** — it is ~50MB and would bloat every clone.
It is not built by CI or the deploy: build and sign it where the release key is
(`scripts/build-app.sh` writes it here), then put it on each server with the
**Publish APK** workflow (`.github/workflows/publish-apk.yml` says how). Deploys
leave the server's existing file in place; `/download` 404s until one is there.

To host it elsewhere instead (S3, a GitHub release asset), point the site at it:
```
NEXT_PUBLIC_APK_URL=https://…/skolar-bot.apk
```

Rebuild locally with:
```bash
export PATH="$HOME/development/flutter/bin:/opt/homebrew/opt/openjdk@17/bin:$PATH"
export JAVA_HOME="/opt/homebrew/opt/openjdk@17"
cd mobile/skolar_app && flutter build apk --release
```

Smaller per-ABI builds (~15–19MB each) come from `--split-per-abi`, but then the
page needs one link per architecture — the universal build keeps it to a single
button.
