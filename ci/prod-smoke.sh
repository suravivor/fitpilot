#!/usr/bin/env bash
# Production READ-ONLY checks after the deploy: no account, no sign-in, no POST — nothing is written.
set -u
B="https://fitpilot.pages.dev"; EXPECT="${EXPECT_BUILD:?}"; UA="FitPilot-Assistant/1.0"; pass=0; fail=0
ok(){ if [ "$2" = "$3" ]; then echo "PASS  $1  [$3]"; pass=$((pass+1)); else echo "FAIL  $1  — expected [$2], got [$3]"; fail=$((fail+1)); fi; }
jv(){ node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const o=JSON.parse(s);const v=process.argv[1].split(".").reduce((a,k)=>a==null?a:a[k],o);console.log(v===undefined?"":typeof v==="object"?JSON.stringify(v):v)}catch{console.log("")}})' "$1"; }
H=$(curl -s -A "$UA" "$B/api/health"); echo "health: $H"
ok "Production build" "$EXPECT" "$(echo "$H" | jv build)"
ok "Production ready" "true" "$(echo "$H" | jv ready)"
ok "x-fitpilot-build header on /" "$EXPECT" "$(curl -s -o /dev/null -D - -A "$UA" "$B/" | tr -d '\r' | awk -F': ' 'tolower($1)=="x-fitpilot-build"{print $2}')"
G=$(curl -s -A "$UA" "$B/connect/guide")
ok "guide has the one-click section (#pair)" "yes" "$(echo "$G" | grep -q 'id="pair"' && echo yes || echo no)"
ok "guide names the exchange endpoint" "yes" "$(echo "$G" | grep -q '/api/connect/v1/pair' && echo yes || echo no)"
O=$(curl -s -A "$UA" "$B/api/connect/v1/openapi")
ok "OpenAPI documents POST /api/connect/v1/pair" "pair" "$(echo "$O" | jv 'paths./api/connect/v1/pair.post.operationId' 2>/dev/null)"
ok "exchange endpoint exists (GET → 405, POST only)" "405" "$(curl -s -o /dev/null -w '%{http_code}' -A "$UA" "$B/api/connect/v1/pair")"
# /connect renders a signed-out view (200) with a sign-in link (by design since 12-06), not a redirect.
CH=$(curl -s -w '\n%{http_code}' -A "$UA" "$B/connect")
ok "/connect answers 200" "200" "$(echo "$CH" | tail -1)"
ok "/connect signed-out view offers sign-in back to /connect" "yes" "$(echo "$CH" | grep -q 'data-testid="connect-login"' && echo "$CH" | grep -q 'login?next=/connect' && echo yes || echo no)"
# Four urgent items — GET only, nothing that writes (a keyless API call would record a rate-limit row, so none here).
ok "OAuth auth-server metadata (S256)" '["S256"]' "$(curl -s -A "$UA" "$B/.well-known/oauth-authorization-server" | jv code_challenge_methods_supported)"
ok "OAuth resource metadata → /api/mcp" "$B/api/mcp" "$(curl -s -A "$UA" "$B/.well-known/oauth-protected-resource" | jv resource)"
ok "MCP endpoint exists (GET → 405, POST only)" "405" "$(curl -s -o /dev/null -w '%{http_code}' -A "$UA" "$B/api/mcp")"
ok "QR landing page /q answers" "200" "$(curl -s -o /dev/null -w '%{http_code}' -A "$UA" "$B/q")"
ok "guide documents MCP (#mcp)" "yes" "$(curl -s -A "$UA" "$B/connect/guide" | grep -q 'id="mcp"' && echo yes || echo no)"
ok "OpenAPI documents get_photo_shares" "get_photo_shares" "$(curl -s -A "$UA" "$B/api/connect/v1/openapi" | jv 'paths./api/connect/v1/tools/get_photo_shares.get.operationId')"
ok "consent page refuses an unknown client (no redirect)" "yes" "$(curl -s -A "$UA" "$B/oauth/authorize" | grep -q 'החיבור לא תקין' && echo yes || echo no)"
echo "RESULT: $pass passed, $fail failed"; [ "$fail" = 0 ]
