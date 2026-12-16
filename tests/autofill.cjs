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
  const helloFailed = context.errorMessage("hello_failed");
  const helloUnavailable = context.errorMessage("hello_unavailable");
  assert.match(badPw, /Wrong master password/);
  assert.match(badPw, /Check the host/);
  assert.match(missing, /Vault not found/);
  assert.match(expired, /Session expired/);
  assert.match(changed, /Vault changed/);
  assert.match(noHost, /Native host not installed/);
  assert.match(helloFailed, /Windows Hello verification failed/);
  assert.match(helloUnavailable, /Windows Hello is not enabled or unavailable/);
  assert.equal(new Set([badPw, missing, expired, changed, noHost, helloFailed, helloUnavailable]).size, 7);
});

function inlineFixture() {
  const f = fixture();
  const events = { user: [], pass: [] };
  f.user.dispatchEvent = e => events.user.push(e.type);
  f.pass.dispatchEvent = e => events.pass.push(e.type);
  f.pass.getBoundingClientRect = () => ({ top: 100, left: 40, width: 200, height: 32, right: 240, bottom: 132 });
  const bodyChildren = [];
  const makeEl = tag => {
    const el = {
      tagName: tag.toUpperCase(),
      children: [],
      attributes: {},
      style: {},
      hidden: false,
      textContent: "",
      innerHTML: "",
      className: "",
      type: "",
      removed: false,
      setAttribute(k, v) { this.attributes[k] = v; },
      append(...nodes) { this.children.push(...nodes); },
      remove() {
        this.removed = true;
        const idx = bodyChildren.indexOf(this);
        if (idx >= 0) bodyChildren.splice(idx, 1);
      },
      attachShadow({ mode }) {
        el.shadowMode = mode;
        const root = {
          children: [],
          append(...nodes) { this.children.push(...nodes); }
        };
        el._shadow = root;
        return root;
      }
    };
    return el;
  };
  f.context.document.createElement = makeEl;
  f.context.document.body = {
    children: bodyChildren,
    append(...nodes) { bodyChildren.push(...nodes); }
  };
  f.context.document.addEventListener = () => {};
  f.context.document.removeEventListener = () => {};
  const inlineCode = require("node:fs").readFileSync("extension/inline.js", "utf8");
  vm.runInNewContext(inlineCode, f.context);
  return { ...f, events, bodyChildren };
}

test("inline picker attaches shadow-DOM icon, shows dropdown, fills on click, and cleans up", async () => {
  const f = inlineFixture();
  let pickedIndex = null;
  const mounted = f.context.__cifraInline(
    site,
    [["Example", "alice"], ["Backup", "bob"]],
    async index => {
      pickedIndex = index;
      return { data: ["bob", "s3cr3t"] };
    }
  );
  assert.equal(mounted, true);
  assert.equal(f.bodyChildren.length, 1);
  const host = f.bodyChildren[0];
  assert.equal(host.shadowMode, "closed");
  const wrap = host._shadow.children[1];
  const [trigger, menu] = wrap.children;
  assert.equal(menu.hidden, true);
  trigger.onclick({ preventDefault() {}, stopPropagation() {} });
  assert.equal(menu.hidden, false);
  assert.equal(menu.children.length, 2);
  assert.equal(menu.children[1].textContent, "Backup \u00b7 bob");

  await menu.children[1].onclick({ preventDefault() {}, stopPropagation() {} });
  assert.equal(pickedIndex, 1);
  assert.equal(f.user.value, "bob");
  assert.equal(f.pass.value, "s3cr3t");
  assert.deepEqual(f.events.user, ["input", "change"]);
  assert.deepEqual(f.events.pass, ["input", "change"]);
  assert.equal(host.removed, true);
  assert.equal(f.bodyChildren.length, 0);
});

test("inline picker rejects invalid form or empty labels", () => {
  for (const alter of [
    f => f.form.action = "https://other.test",
    f => f.form.method = "get",
    f => f.context.window.top = {},
    f => f.pass.autocomplete = "new-password",
    f => f.context.document.querySelectorAll = () => [f.pass, f.pass]
  ]) {
    const f = inlineFixture();
    alter(f);
    assert.equal(f.context.__cifraInline(site, [["Example", "alice"]]), false);
    assert.equal(f.bodyChildren.length, 0);
  }
  const empty = inlineFixture();
  assert.equal(empty.context.__cifraInline(site, []), false);
});

test("login capture inspection and new vs update classification", () => {
  const f = fixture();
  f.context.document.title = "Sign in to Example";
  assert.equal(f.context.inspectLoginForm(site), null);

  f.user.value = "  alice  ";
  f.pass.value = "typed-secret";
  const captured = structuredClone(f.context.inspectLoginForm(site));
  assert.deepEqual(captured, {
    title: "Sign in to Example",
    host: "example.test",
    username: "alice",
    password: "typed-secret"
  });

  const createPrompt = structuredClone(f.context.classifyLoginCapture(captured, [["Other", "bob"]]));
  assert.deepEqual(createPrompt, {
    mode: "create",
    message: "Save new login for example.test?"
  });

  const updatePrompt = structuredClone(f.context.classifyLoginCapture(captured, [["Example", "Alice"]]));
  assert.deepEqual(updatePrompt, {
    mode: "update",
    message: "Update password for Alice?"
  });

  f.form.method = "get";
  assert.equal(f.context.inspectLoginForm(site), null);
});
