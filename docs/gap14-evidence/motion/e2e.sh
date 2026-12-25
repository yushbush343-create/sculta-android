S=/tmp/claude-0/s/446070854157/scratchpad/motion; W=/home/user/sculta-android/.wt/motion
rm -rf $S/app; mkdir -p $S/app; cp -r $W/app/src/main/assets/. $S/app/; E=$W/../export/app/src/main/assets; cp -r $E/engine $E/vendor $S/app/
export TOKEN=$(python3 -c 'import secrets;print(secrets.token_hex(32))') WPORT=18765
rm -rf $S/jobs; mkdir -m 700 $S/jobs
SCULTA_AI_TOKEN=$TOKEN SCULTA_SPRONG_DIR=$S/sprong SCULTA_SPRONG_BINARY_SHA256=$(sha256sum $S/sprong/generate | cut -d' ' -f1) PYTHONDONTWRITEBYTECODE=1 python3 $W/ai-worker/server.py --root $S/jobs --port $WPORT > $S/out/server.log 2>&1 & SP=$!
sleep 3; curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:$WPORT/v1/health | python3 -c 'import json,sys;print([p for p in json.load(sys.stdin)["providers"] if p["id"]=="sprong-motion"])'
cd $S; timeout 500 venv/bin/python e2e.py "$@"; kill $SP
