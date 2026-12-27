#!/bin/bash
# Sets up a hub with a Google Chat bot on Google Cloud. For Cloud Shell, in a project of its own: docs/chat-hub.md goes through it.
# It is here to be read, so it says what it does. Run it again at any time: it goes on with what is there, and brings the hub up to the
# version that this file came with.
#
#   bash hub/google.sh               set it up, or update it
#     --who <group or people>        who may find and use the bot, with commas between them
#     --domains <example.org,…>      whose people it answers. Without this, only those of your own address's domain
#     --name <name>                  what the bot is called
#     --region <region>              where it runs, as in europe-west1. This can't be changed later
#   bash hub/google.sh list          which computers are linked
#   bash hub/google.sh unlink <id>   take one away
set -euo pipefail
export CLOUDSDK_CORE_DISABLE_PROMPTS=1
ROOT=$(cd "$(dirname "$0")/.." && pwd)
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
stop() { echo >&2; echo "$@" >&2; exit 1; }
# Google takes a while to notice what is new, so what fails is tried again.
try() {
  for n in 1 2 3 4 5 6 7 8; do "$@" 2>"$T/why" && return; sleep 5; done
  return 1
}
again() {
  try "$@" && return
  cat "$T/why" >&2
  stop 'That failed. Once it is solved, run this again.'
}
is() { printf %s "$1" | grep -Eq "^($2)\$"; }

DO=setup WHO='' DOMAINS='' NAME='' REGION='' ID=''
while [ $# -gt 0 ]; do
  case "$1" in
    list) DO=list;;
    unlink) DO=unlink ID=${2:-}; shift;;
    --who) WHO=${2:-}; shift;;
    --domains) DOMAINS=${2:-}; shift;;
    --name) NAME=${2:-}; shift;;
    --region) REGION=${2:-}; shift;;
    *) stop "There is no $1. The first lines of $0 say what there is.";;
  esac
  shift || stop 'Something is missing after that.'
done

P=$(gcloud config get-value project 2>/dev/null)
ME=$(gcloud config get-value account 2>/dev/null)
[ -n "$P" ] || stop 'Choose the project first: gcloud config set project <its id>'
FOLDER="gs://$P-slash-rc-hub"

# In the folder of a hub that is there.
folder() {
  gcloud storage "$@" 2>"$T/why" && return
  cat "$T/why" >&2
  stop "That didn't work in the hub's folder, $FOLDER."
}
if [ $DO = unlink ]; then
  is "$ID" '[0-9a-f]{16}' ||
    stop 'Which one? This shows their ids: bash hub/google.sh list'
  folder rm "$FOLDER/$ID.json"
  echo 'Unlinked. The hub cuts that computer off within a minute.'
  exit
fi
if [ $DO = list ]; then
  folder cp "$FOLDER/*.json" "$T/"
  touch "$T/secret" # the real one stays where it is
  HUB_STATE=$T node "$ROOT/hub/src/main.mjs" list
  exit
fi

case "$ME" in *@g[m]ail.com|*@googlemail.com)
  stop "You are signed in as $ME. Bots in Google Chat are for organizations
with Google Workspace: use your account there, and a project of theirs.";;
esac
echo '1 of 6: turning on the services it uses'
again gcloud services enable run.googleapis.com cloudbuild.googleapis.com \
  artifactregistry.googleapis.com storage.googleapis.com iam.googleapis.com \
  logging.googleapis.com pubsub.googleapis.com chat.googleapis.com \
  gsuiteaddons.googleapis.com
# What an earlier run was told still counts, and so does what somebody has
# changed in Google's console since.
HAD=$(again gcloud beta workspace-add-ons chat-app-config describe \
  --format='value(displayName)')
if [ -n "$HAD" ]; then
  gcloud pubsub subscriptions describe slash-rc-hub >/dev/null 2>&1 ||
    stop "This project has another Chat app, $HAD. Use a project of its own."
  WHO=${WHO:-$(again gcloud beta workspace-add-ons chat-app-config describe \
    --format='value(interactiveFeatureConfig.allowlistedTestingPrincipals)')}
fi
PLACE=$(gcloud storage buckets describe "$FOLDER" --format='value(location)' \
  2>/dev/null | tr '[:upper:]' '[:lower:]' || true)
[ -z "$PLACE" ] || [ -z "$REGION" ] || [ "$PLACE" = "$REGION" ] ||
  stop "This hub runs in $PLACE. For another region, use another project."
REGION=${PLACE:-${REGION:-us-central1}}
NAME=${NAME:-${HAD:-slash-rc}}
DOMAINS=${DOMAINS:-$(gcloud storage cat "$FOLDER/domains" 2>/dev/null || true)}
DOMAINS=$(printf %s "${DOMAINS:-${ME#*@}}" | tr -d ' ' | tr '[:upper:]' '[:lower:]')
if [ -z "$WHO" ]; then
  echo "
This makes a bot called $NAME in Google Chat, for people at $DOMAINS.
Its hub runs in the project $P, in $REGION.
It runs all day and night, and Google charges about 45 dollars a month for
that. docs/chat-hub.md has cheaper ways.

Who may find and use the bot? A Google group is best, as in
developers@example.org. Or people's addresses, with commas between them.
Press Enter if it's only you for now. You can run this again later."
  read -r -p '> ' WHO || true
fi
WHO=$(printf %s "${WHO:-$ME}" | tr ';' ',' | tr -d ' ')
A="[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+" D='[a-z0-9-]+(\.[a-z0-9-]+)+'
is "$WHO" "$A(,$A)*" || stop "Those aren't addresses: $WHO"
is "$DOMAINS" "$D(,$D)*" || stop "Those aren't domains: $DOMAINS"
is "$NAME" '[A-Za-z0-9][A-Za-z0-9 ._-]{2,24}' ||
  stop 'The name can have 3 to 25 letters, digits and spaces.'
is "$REGION" '[a-z]+-[a-z]+[0-9]+' || stop "There is no region $REGION."
HUB="slash-rc-hub@$P.iam.gserviceaccount.com"
BUILD="slash-rc-build@$P.iam.gserviceaccount.com"

echo '2 of 6: a queue for what people write and press in Google Chat'
gcloud pubsub topics describe slash-rc >/dev/null 2>&1 ||
  again gcloud pubsub topics create slash-rc
gcloud pubsub subscriptions describe slash-rc-hub >/dev/null 2>&1 ||
  again gcloud pubsub subscriptions create slash-rc-hub --topic=slash-rc \
    --ack-deadline=10 --message-retention-duration=1d --expiration-period=never
# Only Google Chat may write to it. Whoever else could, could press Allow.
again gcloud beta services identity create \
  --service=gsuiteaddons.googleapis.com >/dev/null
CHAT=$(again gcloud workspace-add-ons get-authorization \
  --format='value(serviceAccountEmail)')
echo '{"bindings": [{"role": "roles/pubsub.publisher",
  "members": ["serviceAccount:'"$CHAT"'"]}]}' > "$T/queue.json"
try gcloud pubsub topics set-iam-policy slash-rc "$T/queue.json" >/dev/null || {
  cat "$T/why" >&2
  grep -q 'permitted customer\|allowedPolicyMember' "$T/why" ||
    stop 'That failed. Once it is solved, run this again.'
  stop "Your organization has a rule about who may be given access, and it leaves
out the account that Google Chat uses. Whoever may change those rules can
make an exception for this project alone:

  echo '{\"constraint\": \"constraints/iam.allowedPolicyMemberDomains\",
    \"listPolicy\": {\"allValues\": \"ALLOW\"}}' > allow.json
  gcloud resource-manager org-policies set-policy allow.json --project=$P

It takes a few minutes to count. Then run this again. Afterwards the
exception can go: what was given stays."
}

echo '3 of 6: an account for the hub, which may read that queue and no more'
account() {
  gcloud iam service-accounts describe "$1" >/dev/null 2>&1 ||
    again gcloud iam service-accounts create "${1%%@*}" --display-name="$2"
}
account "$HUB" 'slash-rc hub'
again gcloud pubsub subscriptions add-iam-policy-binding slash-rc-hub \
  --role=roles/pubsub.subscriber --member="serviceAccount:$HUB" >/dev/null

echo '4 of 6: a folder for the few things that the hub has to remember'
[ -n "$PLACE" ] || again gcloud storage buckets create "$FOLDER" \
  --location="$REGION" --uniform-bucket-level-access \
  --public-access-prevention --soft-delete-duration=0
again gcloud storage buckets add-iam-policy-binding "$FOLDER" \
  --role=roles/storage.objectUser --member="serviceAccount:$HUB" >/dev/null
printf %s "$DOMAINS" > "$T/domains"
again gcloud storage cp "$T/domains" "$FOLDER/domains"

echo '5 of 6: the hub itself. This takes a few minutes'
# Google writes down each request to a service by itself, with the address that
# it comes from: where everybody's computer is, and when. Not for this service.
case "$(gcloud logging sinks describe _Default 2>/dev/null)" in
  *slash-rc-hub-requests*) ;;
  *)
    THOSE='resource.labels.service_name="slash-rc-hub"'
    THOSE="$THOSE"' AND log_id("run.googleapis.com/requests")'
    try gcloud logging sinks update _Default \
      --add-exclusion="name=slash-rc-hub-requests,filter=$THOSE" >/dev/null || {
      cat "$T/why" >&2
      echo "So Google's own log will have the address that each computer connects
from, and when. The rest goes on. Run this again to try that once more."
    };;
esac
account "$BUILD" 'builds the slash-rc hub'
again gcloud projects add-iam-policy-binding "$P" --condition=None \
  --role=roles/run.builder --member="serviceAccount:$BUILD" >/dev/null
mkdir -p "$T/hub/relay/src"
cp -R "$ROOT/hub" "$ROOT/lib" "$ROOT/web" "$ROOT/package.json" "$T/hub/"
cp "$ROOT/relay/src/limits.mjs" "$T/hub/relay/src/"
cp "$ROOT/deploy/images/hub.Dockerfile" "$T/hub/Dockerfile"
N=$(again gcloud projects describe "$P" --format='value(projectNumber)')
URL="https://slash-rc-hub-$N.$REGION.run.app"
# One of it, always there: it holds the connections to Google Chat and to every
# computer. Anybody can connect. The hub itself decides who gets in.
for n in 1 2 3; do
  VOLUME="--add-volume=mount-path=/state,type=cloud-storage,\
bucket=${FOLDER#gs://},mount-options=uid=65532;gid=65532;\
metadata-cache-ttl-secs=0"
  ! gcloud run services describe slash-rc-hub --region="$REGION" \
    >/dev/null 2>&1 || VOLUME='' # it has it already
  gcloud run deploy slash-rc-hub --source="$T/hub" --region="$REGION" \
    --service-account="$HUB" \
    --build-service-account="projects/$P/serviceAccounts/$BUILD" \
    --min=1 --max=1 --concurrency=1000 --timeout=3600 \
    --cpu=1 --memory=512Mi --no-cpu-throttling --execution-environment=gen2 \
    --no-invoker-iam-check --set-env-vars="^;^HUB_URL=$URL;HUB_STATE=/state;\
GCHAT_PROJECT=$P;GCHAT_DOMAINS=$DOMAINS;GCHAT_NAME=$NAME" \
    ${VOLUME:+"$VOLUME"} && break
  [ $n != 3 ] || stop 'That failed. Once it is solved, run this again.'
  echo 'It can be that Google has not noticed the new accounts yet. Once more'
  sleep 60
done
echo 'Waiting until it has reached Google Chat'
for n in $(seq 60); do
  case "$(curl -fsS -m 10 "$URL/health" 2>/dev/null || true)" in
    *'"state":"on"'*) break;;
  esac
  [ "$n" != 60 ] || {
    gcloud logging read 'resource.labels.service_name="slash-rc-hub" AND
      jsonPayload.why:*' --limit=3 --format='value(jsonPayload.why)' >&2 || true
    stop "It hasn't reached Google Chat yet. Above is why, if it knows. Once that
is solved, run this again. What it says: https://console.cloud.google.com/run"
  }
  sleep 5
done

echo '6 of 6: the bot, which only those can find that you named'
echo '{"displayName": "'"$NAME"'", "state": "ACTIVE",
  "description": "Your coding sessions from your computer",
  "avatarUri":
"https://raw.githubusercontent.com/30h3/slash-rc/main/web/icon-512.png",
  "markupSyntax": "MARKUP_SYNTAX_CHAT", "errorLoggingEnabled": true,
  "interactiveFeatureConfig": {
    "connectionConfig": {"cloudPubSubEndpointConfig":
      {"topic": "projects/'"$P"'/topics/slash-rc"}},
    "allowlistedTestingPrincipals": ["'"$(echo "$WHO" | sed 's/,/", "/g')"'"],
    "supportsMultiuserSpaces": false,
    "agenticConfig": {"isAgentic": true}}}' > "$T/bot.json"
again gcloud beta workspace-add-ons chat-app-config update \
  --config-file="$T/bot.json" >/dev/null

echo "
Done. In Google Chat, choose New chat, type $NAME, choose the bot and send
it: hello
It answers with what to do at your computer. It can take Google a few
minutes to show the bot.
Who can find it: ${WHO//,/, }"
