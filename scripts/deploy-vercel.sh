#!/bin/sh
# Links this folder to a Vercel project, copies the three public VITE_* values
# from .env.local into Vercel's Production environment, and deploys.
# Requires: `npx vercel@50 login` done first. (vercel@50 is the newest CLI that runs on Node 18.)
set -e
cd "$(dirname "$0")/.."
V="npx --yes vercel@50"

# Read the values BEFORE linking: `vercel link` can rewrite .env.local.
cp .env.local .env.local.backup
SUPABASE_URL=$(grep '^VITE_SUPABASE_URL=' .env.local | cut -d= -f2-)
ANON_KEY=$(grep '^VITE_SUPABASE_ANON_KEY=' .env.local | cut -d= -f2-)
VAPID_PUBLIC=$(grep '^VITE_VAPID_PUBLIC_KEY=' .env.local | cut -d= -f2-)
if [ -z "$SUPABASE_URL" ] || [ -z "$ANON_KEY" ] || [ -z "$VAPID_PUBLIC" ]; then
  echo "Missing a VITE_* value in .env.local" >&2; exit 1
fi

if [ ! -f .vercel/project.json ]; then
  $V link --yes --project roommate-chores
fi
cp .env.local.backup .env.local && rm .env.local.backup

set_env() {
  $V env rm "$1" production --yes >/dev/null 2>&1 || true
  printf %s "$2" | $V env add "$1" production
}
set_env VITE_SUPABASE_URL "$SUPABASE_URL"
set_env VITE_SUPABASE_ANON_KEY "$ANON_KEY"
set_env VITE_VAPID_PUBLIC_KEY "$VAPID_PUBLIC"

$V deploy --prod --yes
