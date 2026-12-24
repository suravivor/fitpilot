#!/usr/bin/env bash
# The four urgent items, live on the isolated Preview (API level). Creates ONE test user in the Preview DB only.
set -u
B="${BASE:-https://free-compat.fitpilot.pages.dev}"; EXPECT="${EXPECT_BUILD:?}"; UA="FitPilot-Assistant/1.0"; J=$(mktemp); pass=0; fail=0; RID="${GITHUB_RUN_ID:-local}"
ok(){ if [ "$2" = "$3" ]; then echo "PASS  $1  [$3]"; pass=$((pass+1)); else echo "FAIL  $1  — expected [$2], got [$3]"; fail=$((fail+1)); fi; }
jv(){ node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const o=JSON.parse(s);const v=process.argv[1].split(".").reduce((a,k)=>a==null?a:a[k],o);console.log(v===undefined||v===null?"":typeof v==="object"?JSON.stringify(v):v)}catch{console.log("")}})' "$1"; }
code(){ curl -s -o /dev/null -w '%{http_code}' -A "$UA" "$@"; }
ok "Preview runs the build" "$EXPECT" "$(curl -s -A "$UA" "$B/api/health" | jv build)"
EMAIL="e2e-u4-$RID@example.com"; PW="E2e-Passw0rd-$(openssl rand -hex 6)"
curl -s -o /dev/null -A "$UA" -X POST "$B/api/signup" -H 'content-type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"$PW\"}"
CSRF=$(curl -s -A "$UA" -c "$J" -b "$J" "$B/api/auth/csrf" | jv csrfToken)
curl -s -o /dev/null -A "$UA" -c "$J" -b "$J" -X POST "$B/api/auth/callback/credentials" -H 'content-type: application/x-www-form-urlencoded' --data-urlencode "csrfToken=$CSRF" --data-urlencode "email=$EMAIL" --data-urlencode "password=$PW"
ok "signed in" "$EMAIL" "$(curl -s -A "$UA" -b "$J" "$B/api/auth/session" | jv user.email)"
CODE=$(curl -s -A "$UA" -b "$J" -X POST "$B/api/connect/manage/pairings" -H "origin: $B" -H 'content-type: application/json' -d '{}' | jv code)
KEY=$(curl -s -A "$UA" -X POST "$B/api/connect/v1/pair" -H 'content-type: application/json' -d "{\"code\":\"$CODE\",\"assistantName\":\"אודיה\"}" | jv data.token)
AUTH=(-H "authorization: Bearer $KEY")
TID=$(curl -s -A "$UA" -b "$J" "$B/api/photo-shares/targets" | jv targets.0.id)

echo "== 1. photo → assistant → pending proposal"
printf '\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9' > meal.jpg
ok "no consent → nothing sent (403)" "403" "$(code -b "$J" -H "origin: $B" -F "photo=@meal.jpg;type=image/jpeg" -F "tokenId=$TID" -F serving=shared -F portion=0.5 "$B/api/photo-shares")"
ok "consent 'once' → shared (201)" "201" "$(code -b "$J" -H "origin: $B" -F "photo=@meal.jpg;type=image/jpeg" -F "tokenId=$TID" -F serving=shared -F portion=0.5 -F mealSlot=lunch -F consent=once "$B/api/photo-shares")"
SH=$(curl -s -A "$UA" "${AUTH[@]}" "$B/api/connect/v1/tools/get_photo_shares")
SID=$(echo "$SH" | jv data.shares.0.photoShareId)
ok "assistant sees it (shared, half)" "shared|0.5" "$(echo "$SH" | jv data.shares.0.serving)|$(echo "$SH" | jv data.shares.0.portionEaten)"
ok "assistant downloads the image" "200" "$(code "${AUTH[@]}" "$B/api/connect/v1/photos/$SID")"
ok "no key → 401" "401" "$(code "$B/api/connect/v1/photos/$SID")"
AN=$(curl -s -A "$UA" "${AUTH[@]}" -X POST -H 'content-type: application/json' "$B/api/connect/v1/tools/propose_meal" -d "{\"clientRequestId\":\"u4-photo-$RID\",\"photoShareId\":\"$SID\",\"confirmedInChat\":true,\"items\":[{\"name\":\"פסטה\",\"grams\":600,\"origin\":\"photo_estimate\",\"confidence\":\"HIGH\",\"manual\":{\"calories\":900,\"protein\":30,\"carbs\":140,\"fat\":24}}]}")
ok "answer is a PENDING proposal" "pending" "$(echo "$AN" | jv proposal.status)"
ok "counted for half (300 g)" "300" "$(echo "$AN" | jv proposal.preview.items.0.grams)"
ok "image gone after the answer" "404" "$(code "${AUTH[@]}" "$B/api/connect/v1/photos/$SID")"

echo "== 2. targets"
curl -s -o /dev/null -A "$UA" -b "$J" -X POST -H "origin: $B" -H 'content-type: application/json' "$B/api/targets" -d '{"calories":1900,"protein":130,"carbs":190,"fat":68}'
EX=$(curl -s -A "$UA" -b "$J" "$B/api/targets/explain")
ok "change recorded with its reason" "user_edit" "$(echo "$EX" | jv changes.0.kind)"
ok "bounds: ≤1%/week loss" "1" "$(echo "$EX" | jv bounds.maxLossPctPerWeek)"
ok "choose phase 'cut'" "cut" "$(curl -s -A "$UA" -b "$J" -X POST -H "origin: $B" -H 'content-type: application/json' "$B/api/targets/phase" -d '{"phase":"cut"}' | jv phase.phase)"
ok "diet break without end → 422" "422" "$(code -b "$J" -X POST -H "origin: $B" -H 'content-type: application/json' "$B/api/targets/phase" -d '{"phase":"diet_break"}')"

echo "== 3. check-in safety"
CK=$(curl -s -A "$UA" -b "$J" -X POST -H "origin: $B" -H 'content-type: application/json' "$B/api/coach/checkin" -d '{"flags":["chest_breath_faint"]}')
ok "urgent → level 3" "3" "$(echo "$CK" | jv safety.level)"
ok "tap-to-call 101" "101" "$(echo "$CK" | jv safety.responses.0.call)"
ok "hold active" "3" "$(curl -s -A "$UA" -b "$J" "$B/api/coach/safety" | jv hold.level)"
ok "'I'm OK' clears it" "true" "$(curl -s -A "$UA" -b "$J" -X DELETE -H "origin: $B" "$B/api/coach/safety" | jv cleared)"
CK2=$(curl -s -A "$UA" -b "$J" -X POST -H "origin: $B" -H 'content-type: application/json' "$B/api/coach/checkin" -d '{"flags":["compensating"]}')
ok "eating signs → numbers hidden" "true" "$(echo "$CK2" | jv safety.hideNumbers)"
ok "…no calorie target on screen" "" "$(echo "$CK2" | jv analysis.current)"

echo "== 4. QR + OAuth + MCP"
ok "QR landing page" "200" "$(code "$B/q")"
ok "auth-server metadata (S256)" '["S256"]' "$(curl -s -A "$UA" "$B/.well-known/oauth-authorization-server" | jv code_challenge_methods_supported)"
ok "resource metadata → /api/mcp" "$B/api/mcp" "$(curl -s -A "$UA" "$B/.well-known/oauth-protected-resource" | jv resource)"
RED="https://assistant.example/cb"
CID=$(curl -s -A "$UA" -X POST -H 'content-type: application/json' "$B/api/oauth/register" -d "{\"client_name\":\"Instinct\",\"redirect_uris\":[\"$RED\"]}" | jv client_id)
VER=$(openssl rand -base64 48 | tr '+/' '-_' | tr -d '=\n' | cut -c1-64); CH=$(printf '%s' "$VER" | openssl dgst -sha256 -binary | openssl base64 -A | tr '+/' '-_' | tr -d '=')
ok "consent page renders" "200" "$(code -b "$J" "$B/oauth/authorize?response_type=code&client_id=$CID&redirect_uri=$(node -e 'console.log(encodeURIComponent(process.argv[1]))' "$RED")&code_challenge=$CH&code_challenge_method=S256&state=st")"
RD=$(curl -s -A "$UA" -b "$J" -X POST -H "origin: $B" -H 'content-type: application/json' "$B/api/oauth/authorize" -d "{\"decision\":\"approve\",\"client_id\":\"$CID\",\"redirect_uri\":\"$RED\",\"code_challenge\":\"$CH\",\"code_challenge_method\":\"S256\",\"response_type\":\"code\",\"state\":\"st\"}" | jv redirect)
OC=$(node -e 'try{console.log(new URL(process.argv[1]).searchParams.get("code")||"")}catch{console.log("")}' "$RD")
ok "approve → code + state" "st" "$(node -e 'try{console.log(new URL(process.argv[1]).searchParams.get("state"))}catch{console.log("")}' "$RD")"
AT=$(curl -s -A "$UA" -X POST "$B/api/oauth/token" --data-urlencode grant_type=authorization_code --data-urlencode "code=$OC" --data-urlencode "code_verifier=$VER" --data-urlencode "client_id=$CID" --data-urlencode "redirect_uri=$RED" | jv access_token)
ok "token = FitPilot key" "fpc_" "${AT:0:4}"
ok "code reuse refused" "400" "$(code -X POST "$B/api/oauth/token" --data-urlencode grant_type=authorization_code --data-urlencode "code=$OC" --data-urlencode "code_verifier=$VER" --data-urlencode "client_id=$CID" --data-urlencode "redirect_uri=$RED")"
ok "MCP without key → 401" "401" "$(code -X POST -H 'content-type: application/json' "$B/api/mcp" -d '{"jsonrpc":"2.0","id":1,"method":"initialize"}')"
ok "MCP initialize" "FitPilot" "$(curl -s -A "$UA" -X POST -H "authorization: Bearer $AT" -H 'content-type: application/json' "$B/api/mcp" -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}' | jv result.serverInfo.name)"
ok "MCP tools/list has no propose_context" "0" "$(curl -s -A "$UA" -X POST -H "authorization: Bearer $AT" -H 'content-type: application/json' "$B/api/mcp" -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | grep -c propose_context)"
ok "MCP tools/call get_briefing" "false" "$(curl -s -A "$UA" -X POST -H "authorization: Bearer $AT" -H 'content-type: application/json' "$B/api/mcp" -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_briefing","arguments":{}}}' | jv result.isError)"
echo "RESULT: $pass passed, $fail failed"; [ "$fail" = 0 ]
