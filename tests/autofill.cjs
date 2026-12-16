const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const code = require("node:fs").readFileSync("extension/popup.js","utf8");
const site = "https://example.test";
function fixture() {
  const form = {method:"post", action:site, querySelector:()=>null, querySelectorAll:()=>[user,pass]};
  const input = type => ({type,form,value:"",autocomplete:"",getClientRects:()=>[1],dispatchEvent(){}});
  const user = input("email"), pass = input("password");
  const window = {};
  window.top = window;
  const context = {
    URL, Event, window, location:new URL(site), getComputedStyle:()=>({visibility:"visible"}),
    document:{querySelector:sel=>(sel.includes("one-time-code")||sel.includes("captcha"))?null:{},querySelectorAll:()=>[pass]}
  };
  vm.runInNewContext(code.slice(code.indexOf("function fill("),code.indexOf("form.onsubmit")),context);
  return {context,form,user,pass};
}
test("fill a single same-origin login",()=>{
  const {context,user,pass} = fixture();
  assert.ok(context.fill(site,"user","sample"));
  assert.equal(user.value,"user");
  assert.ok(pass.value.length);
});
for (const change of [
  f=>f.form.action="https://other.test",
  f=>f.form.method="get",
  f=>f.context.window.top={},
  f=>f.context.location=new URL("https://sub.example.test"),
  f=>f.pass.autocomplete="new-password",
  f=>f.context.document.querySelectorAll=()=>[f.pass,f.pass]
]) test(String(change),()=>{
  const f = fixture(); change(f);
  assert.equal(f.context.fill(site,"user","sample"),false);
  assert.ok(!f.pass.value && !f.user.value);
});

function changeFixture() {
  const f = fixture();
  const fields = ['current-password','new-password','new-password'].map(autocomplete => ({
    ...f.pass, autocomplete, matches:()=>false, closest:()=>null, isConnected:true,
    hasAttribute:()=>false, maxLength:-1, minLength:-1, validity:{valid:true}
  }));
  f.form.elements = fields;
  f.form.checkValidity = () => true;
  f.submitted = 0;
  f.form.requestSubmit = () => { f.submitted++; };
  f.context.document.querySelectorAll = () => fields;
  f.fields = fields;
  return f;
}
test("change requires a same-origin, unambiguous, empty form",()=>{
  for (const alter of [
    f=>f.form.action="https://other.test",
    f=>f.form.method="get",
    f=>f.fields[2].autocomplete="current-password",
    f=>f.fields[1].getClientRects=()=>[],
    f=>f.fields[0].hasAttribute=()=>true,
    f=>f.fields[1].maxLength=1,
    f=>f.fields[1].validity.valid=false,
    f=>f.fields[2].value="existing",
    f=>f.fields[2].form=null,
    f=>f.context.window.top={}
  ]) {
    const f=changeFixture();
    alter(f);
    const before=f.fields.map(el=>el.value);
    assert.equal(f.context.changeForm(site,"old","next"),false);
    assert.deepEqual(f.fields.map(el=>el.value),before);
  }
});
test("change inspection is read-only and fill maps autocomplete roles",()=>{
  const f=changeFixture();
  f.fields.reverse();
  assert.ok(f.context.changeForm(site));
  assert.ok(f.fields.every(el=>!el.value));
  assert.ok(f.context.changeForm(site,"old","next"));
  assert.deepEqual(f.fields.map(el=>el.value),["next","next","old"]);
  assert.ok(f.context.changeForm(site,"old","next"));
  assert.deepEqual(f.fields.map(el=>el.value),["next","next","old"]);
  f.fields[1].value="different";
  assert.equal(f.context.changeForm(site,"old","next"),false);
  assert.equal(f.fields[1].value,"different");
});
test("submit only runs after explicit call and guards captcha and 2fa",()=>{
  const f=changeFixture();
  assert.equal(f.context.submitChangeForm(site),"invalid");
  assert.equal(f.submitted,0);
  assert.ok(f.context.changeForm(site,"old","next"));
  assert.equal(f.context.submitChangeForm(site),"submitted");
  assert.equal(f.submitted,1);
  const g=changeFixture();
  g.context.document.querySelector = sel => sel.includes("one-time-code") ? {} : null;
  assert.ok(g.context.changeForm(site,"old","next"));
  assert.equal(g.context.submitChangeForm(site),"2fa");
  assert.equal(g.submitted,0);
  const h=changeFixture();
  h.context.document.querySelector = sel => sel.includes("captcha") ? {getClientRects:()=>[1]} : null;
  assert.ok(h.context.changeForm(site,"old","next"));
  assert.equal(h.context.submitChangeForm(site),"captcha");
  assert.equal(h.submitted,0);
  const c=changeFixture();
  assert.ok(c.context.changeForm(site,"old","next"));
  assert.ok(c.context.clearChangeForm(site));
  assert.ok(c.fields.every(el=>!el.value));
});

test("popup error messages distinguish host error codes",()=>{
  const context = {};
  vm.runInNewContext(code.slice(code.indexOf("const FAILURE_MESSAGE"),code.indexOf("async function lookup")),context);
  const badPw = context.errorMessage("bad_password");
  const missing = context.errorMessage("vault_not_found");
  const expired = context.errorMessage("session_expired");
  const changed = context.errorMessage("vault_changed");
  const noHost = context.errorMessage("host_not_found");
  assert.match(badPw, /Wrong master password/);
  assert.match(badPw, /Check the host/);
  assert.match(missing, /Vault not found/);
  assert.match(expired, /Session expired/);
  assert.match(changed, /Vault changed/);
  assert.match(noHost, /Native host not installed/);
  assert.equal(new Set([badPw, missing, expired, changed, noHost]).size, 5);
});
