#!/usr/bin/env bash
# One-click connection, end to end against the LIVE isolated Preview (free-compat). Creates ONE test user in the
# isolated Preview DB only. Prints every check; exits non-zero if any fails.
set -u
B="${BASE:-https://free-compat.fitpilot.pages.dev}"; EXPECT="${EXPECT_BUILD:?}"
UA="FitPilot-Assistant/1.0"; J=$(mktemp); pass=0; fail=0
ok(){ if [ "$2" = "$3" ]; then echo "PASS  $1  [$3]"; pass=$((pass+1)); else echo "FAIL  $1  — expected [$2], got [$3]"; fail=$((fail+1)); fi; }
jv(){ node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const o=JSON.parse(s);const v=process.argv[1].split(".").reduce((a,k)=>a==null?a:a[k],o);console.log(v===undefined?"":typeof v==="object"?JSON.stringify(v):v)}catch{console.log("")}})' "$1"; }
code(){ curl -s -o /dev/null -w '%{http_code}' -A "$UA" "$@"; }

H=$(curl -s -A "$UA" "$B/api/health")
ok "Preview runs the approved build" "$EXPECT" "$(echo "$H" | jv build)"
ok "Preview ready" "true" "$(echo "$H" | jv ready)"

EMAIL="e2e-oneclick-${GITHUB_RUN_ID:-local}@example.com"; PW="E2e-Passw0rd-$(openssl rand -hex 6)"
ok "sign up test user (isolated Preview DB)" "true" "$(curl -s -A "$UA" -X POST "$B/api/signup" -H 'content-type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"$PW\"}" | jv ok)"
CSRF=$(curl -s -A "$UA" -c "$J" -b "$J" "$B/api/auth/csrf" | jv csrfToken)
curl -s -o /dev/null -A "$UA" -c "$J" -b "$J" -X POST "$B/api/auth/callback/credentials" -H 'content-type: application/x-www-form-urlencoded' --data-urlencode "csrfToken=$CSRF" --data-urlencode "email=$EMAIL" --data-urlencode "password=$PW"
ok "signed in (session)" "$EMAIL" "$(curl -s -A "$UA" -b "$J" "$B/api/auth/session" | jv user.email)"

ok "connection screen shows the one-click button" "1" "$(curl -s -A "$UA" -b "$J" "$B/connect" | grep -c 'data-testid="oneclick-start"')"
ok "manual key is only under Advanced (not on first paint)" "0" "$(curl -s -A "$UA" -b "$J" "$B/connect" | grep -c 'data-testid="connect-instinct"')"
ok "create code without same-origin is refused" "403" "$(code -b "$J" -X POST "$B/api/connect/manage/pairings" -H 'content-type: application/json' -d '{}')"

R=$(curl -s -A "$UA" -b "$J" -X POST "$B/api/connect/manage/pairings" -H "origin: $B" -H 'content-type: application/json' -d '{}')
CODE=$(echo "$R" | jv code); PID=$(echo "$R" | jv id); MSG=$(echo "$R" | jv message); WA=$(echo "$R" | jv whatsappUrl)
ok "one tap → one-time code XXXX-XXXX" "1" "$(echo "$CODE" | grep -cE '^[23456789A-HJKMNP-Z]{4}-[23456789A-HJKMNP-Z]{4}$')"
ok "message contains the code" "yes" "$(echo "$MSG" | grep -q "$CODE" && echo yes || echo no)"
ok "message contains this site's exchange URL" "yes" "$(echo "$MSG" | grep -qF "$B/api/connect/v1/pair" && echo yes || echo no)"
ok "message / WhatsApp link contain no key" "0" "$(echo "$R" | grep -c 'fpc_')"
ok "WhatsApp link is a wa.me share link" "1" "$(echo "$WA" | grep -c '^https://wa.me/?text=')"
ok "pairing status pending" "pending" "$(curl -s -A "$UA" -b "$J" "$B/api/connect/manage/pairings/$PID" | jv status)"

ok "wrong code → 400 INVALID_CODE" "400" "$(code -X POST "$B/api/connect/v1/pair" -H 'content-type: application/json' -d '{"code":"ZZZZ-ZZZZ"}')"
P=$(curl -s -A "$UA" -D hdr.txt -X POST "$B/api/connect/v1/pair" -H 'content-type: application/json' -d "{\"code\":\"$CODE\"}")
KEY=$(echo "$P" | jv data.token)
ok "exchange code → 201" "201" "$(head -1 hdr.txt | awk '{print $2}')"
ok "exchange response is no-store" "1" "$(grep -ci '^cache-control: no-store' hdr.txt)"
ok "issued an assistant key" "1" "$(echo "$KEY" | grep -cE '^fpc_[A-Za-z0-9_-]{43}$')"
ok "scopes exclude propose:context and propose:edit" "0" "$(echo "$P" | jv data.scopes | grep -cE 'propose:(context|edit)')"
ok "same code again → 400 (single use)" "400" "$(code -X POST "$B/api/connect/v1/pair" -H 'content-type: application/json' -d "{\"code\":\"$CODE\"}")"
ok "pairing status connected" "connected" "$(curl -s -A "$UA" -b "$J" "$B/api/connect/manage/pairings/$PID" | jv status)"

AUTH=(-H "authorization: Bearer $KEY")
ok "key reads get_today" "200" "$(code "${AUTH[@]}" "$B/api/connect/v1/tools/get_today")"
W0=$(curl -s -A "$UA" "${AUTH[@]}" "$B/api/connect/v1/tools/get_today" | jv data.water.ml)
PR=$(curl -s -A "$UA" "${AUTH[@]}" -X POST -H 'content-type: application/json' "$B/api/connect/v1/tools/propose_water" -d "{\"clientRequestId\":\"e2e-water-${GITHUB_RUN_ID:-local}\",\"ml\":300}")
ok "proposal created as pending" "pending" "$(echo "$PR" | jv proposal.status)"
ok "proposal not saved" "false" "$(echo "$PR" | jv proposal.saved)"
ok "approval required" "true" "$(echo "$PR" | jv approvalRequired)"
ok "water unchanged before approval" "$W0" "$(curl -s -A "$UA" "${AUTH[@]}" "$B/api/connect/v1/tools/get_today" | jv data.water.ml)"
ok "context rejected (403)" "403" "$(code "${AUTH[@]}" -X POST -H 'content-type: application/json' "$B/api/connect/v1/tools/propose_context" -d '{"clientRequestId":"e2e-context-0001","type":"constraint","text":"travel"}')"
ok "edit rejected (403)" "403" "$(code "${AUTH[@]}" -X POST -H 'content-type: application/json' "$B/api/connect/v1/tools/propose_fix_amount" -d '{"clientRequestId":"e2e-edit-00001","entryId":"x","amount":1}')"
ok "first call visible on the screen" "1" "$(curl -s -A "$UA" -b "$J" "$B/api/connect/manage/pairings/$PID" | grep -c '"lastUsedAt":"20')"

TID=$(curl -s -A "$UA" -b "$J" "$B/api/connect/manage/pairings/$PID" | jv tokenId)
ok "connection listed with channel pairing" "pairing" "$(curl -s -A "$UA" -b "$J" "$B/api/connect/manage/tokens" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const o=JSON.parse(s);const a=Array.isArray(o)?o:(o.tokens||o.data||[]);const t=a.find(x=>x.id===process.argv[1]);console.log(t?t.channel:"")})' "$TID")"
ok "disconnect (one tap)" "200" "$(code -b "$J" -X DELETE -H "origin: $B" "$B/api/connect/manage/tokens/$TID")"
ok "next call with the key → 401" "401" "$(code "${AUTH[@]}" "$B/api/connect/v1/tools/get_today")"
ok "pairing status revoked" "revoked" "$(curl -s -A "$UA" -b "$J" "$B/api/connect/manage/pairings/$PID" | jv status)"

echo "RESULT: $pass passed, $fail failed"; [ "$fail" = 0 ]
