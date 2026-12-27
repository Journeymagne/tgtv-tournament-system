const test = require("node:test");
const assert = require("node:assert/strict");
const { profile } = require("../../public/history/history");

const player = {id:"guest",name:"Old nick",aliases:["New nick"],eventKeys:["cup"]};
const data = {players:[player],events:[{key:"cup",name:"Cup",start:"2025-11-10T00:00:00Z"}]};

test("a guest record offers sign-in, a request or its status according to the current account", () => {
  globalThis.KTCompanion = {loginUrl:()=>"/account?next=archive"};
  try {
    assert.match(profile(data,"guest"),/Войдите, чтобы привязать свои результаты/);
    const render = (fields,mine=[]) => profile({...data,players:[{...player,...fields}],claims:{mine}},"guest");
    assert.doesNotMatch(render({}),/data-archive-claim/);
    const guest = {claimVersion:"v1"};
    assert.match(render(guest),/Отправить заявку/);
    const waiting = render(guest,[{identityId:"guest",status:"pending"}]);
    assert.match(waiting,/Заявка на проверке/);
    assert.doesNotMatch(waiting,/data-archive-claim/);
    assert.match(render(guest,[{identityId:"guest",status:"declined"}]),/Заявка отклонена[\s\S]*Отправить заявку/);
    assert.doesNotMatch(render({userId:1}),/data-archive-claim/);
  } finally { delete globalThis.KTCompanion; }
});

test("admin review links the archive, events and profile, escapes notes and allows only decline on stale claims", () => {
  globalThis.KTAppearance = {locale:"en"};
  try {
    const pending = {id:6,userId:7,userName:"Player",guestName:"Old nick",identityId:"guest",note:"<script>bad</script>"};
    const review = canApprove => profile({...data,claims:{mine:[],pending:[{...pending,canApprove}]}},"guest");
    const html = review(true);
    for (const text of ["Result linking requests","players/7","event=cup&amp;focus=guest","player=guest",
      "&lt;script&gt;bad&lt;/script&gt;","Approve","Decline"]) assert.ok(html.includes(text),text);
    assert.doesNotMatch(html,/<script>/);
    assert.match(review(false),/Decline/);
    assert.doesNotMatch(review(false),/Approve/);
  } finally { delete globalThis.KTAppearance; }
});
