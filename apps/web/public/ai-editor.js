// quick(prompt): built-in commands (graphics-chat.js), used when ChatGPT isn't connected; resolves to a reply.
export function aiEditor({ el, api, projectId, getSelection, close, outcome, quick }) {
  const usage = () => el("a", { href: "https://chatgpt.com/settings/usage", target: "_blank", rel: "noopener noreferrer" }, "Manage usage");
  const messages = [];
  let working = false;
  let statusRequest;
  let turn;
  let disposed = false;
  let account;

  const notice = el("p", { class: "ai-notice muted hidden", role: "status" });
  const connection = el("div", { class: "ai-connection" });
  const log = el("div", { class: "ai-log", role: "log", "aria-label": "Editing conversation", "aria-live": "polite" });
  const suggestions = el("div", { class: "ai-suggestions" }, [
    ["Documentary theme", "Use the documentary theme"],
    ["Glass theme", "Use the glass theme"],
    ["Animation style", "Make the animations pop, and faster"],
    ["Colour", "Change the accent to orange"],
    ["Add a quote", "Add a quote: "],
    ["Add a list", "Add a list: First point, second point, third point"],
    ["Punch in", "Zoom in slowly"],
  ].map(([label, prompt]) => el("button", { class: "btn sm", type: "button", onclick: () => {
    input.value = prompt;
    input.focus();
  } }, label)));

  const input = el("textarea", { rows: 3, maxlength: 4000, placeholder: "Describe an edit, like: make the animations pop", "aria-label": "Editing request", onkeydown: (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  } });
  const send = el("button", { class: "btn primary sm", type: "submit" }, "Send");
  const plan = el("div", { class: "ai-plan muted" });
  const form = el("form", { class: "ai-composer", onsubmit: (event) => {
    event.preventDefault();
    void submit();
  } }, input, el("div", { class: "ai-composer-actions" },
    plan, send));
  const panel = el("aside", { class: "ai-editor hidden", id: "ai-editor", "aria-label": "AI Editor" },
    el("header", { class: "ai-heading" }, el("h2", {}, "AI Editor"),
      el("button", { class: "btn ghost icon", "aria-label": "Close AI Editor", onclick: close }, "×")),
    connection, log, notice, form);

  const outcomeText = {
    "first-connected": "Your editing requests use your existing ChatGPT plan.",
    cancelled: "ChatGPT sign-in was cancelled.",
    failed: "ChatGPT sign-in couldn’t finish. Try again.",
    "permission-required": "Allow Edigator to use your ChatGPT plan when you connect.",
  };
  if (outcome && Object.hasOwn(outcomeText, outcome)) showNotice(outcomeText[outcome]);

  function showNotice(text, danger = false) {
    notice.textContent = text;
    notice.classList.toggle("hidden", !text);
    notice.classList.toggle("ai-error", danger);
  }

  function showStatus(info) {
    account = info;
    const connected = info.state === "connected";
    plan.replaceChildren(...(connected ? ["Using ChatGPT plan", usage()] : ["Built-in commands"]));
    connection.classList.toggle("connected", connected);
    if (!log.childElementCount) log.append(suggestions);
    if (!connected) {
      const explanations = {
        disconnected: "Change graphics and animation below. Connect ChatGPT to ask for any edit.",
        expired: "Reconnect your ChatGPT account to keep editing with AI.",
        "permission-required": "Edigator needs permission to use your ChatGPT plan.",
        unavailable: "Type what to change: themes, graphics, animation, colours, fonts, zooms.",
        "use-loopback": "Switch to Edigator’s local address to connect ChatGPT.",
      };
      const canConnect = ["disconnected", "expired", "permission-required"].includes(info.state);
      connection.replaceChildren(...[el("p", { class: "muted" }, explanations[info.state]),
        canConnect ? el("button", { class: "btn ai-sign-in", type: "button", onclick: (event) => connect(event.currentTarget) }, "Continue with ChatGPT") : null,
        info.state === "expired" || info.state === "permission-required"
          ? el("button", { class: "btn ghost", type: "button", onclick: (event) => disconnect(event.currentTarget) }, "Sign out") : null,
        info.state === "use-loopback" ? el("a", { class: "btn", href: `${info.origin}/?ai=open#/p/${projectId}` }, "Open local editor") : null].filter(Boolean));
      return;
    }
    connection.replaceChildren(el("div", { class: "ai-account" }, el("i"),
      el("span", { title: info.email ?? "ChatGPT connected" }, info.email ?? "ChatGPT connected")),
      el("button", { class: "btn ghost sm", type: "button", onclick: (event) => disconnect(event.currentTarget) }, "Sign out"));
  }

  function refreshStatus() {
    if (statusRequest) return statusRequest;
    if (!account) connection.replaceChildren(el("p", { class: "muted", role: "status" }, "Checking ChatGPT connection…"));
    statusRequest = api("GET", "/ai/status").then((info) => {
      if (!disposed) showStatus(info);
    }).catch((error) => {
      const message = error.status === 404
        ? "This Edigator server doesn’t have the AI Editor update loaded. Stop it, start it again, then retry here."
        : error.message;
      if (!disposed) connection.replaceChildren(el("p", { class: "ai-error", role: "alert" }, message),
        el("button", { class: "btn", type: "button", onclick: refreshStatus }, "Try again"));
    }).finally(() => { statusRequest = undefined; });
    return statusRequest;
  }

  async function connect(button) {
    button.disabled = true;
    showNotice("");
    try {
      const { url } = await api("POST", "/ai/auth/start", { projectId });
      if (!disposed) location.assign(url);
    } catch (error) {
      showNotice(error.message, true);
      button.disabled = false;
    }
  }

  async function disconnect(button) {
    if (working) return;
    button.disabled = true;
    try {
      const { revoked } = await api("POST", "/ai/auth/disconnect", {});
      messages.length = 0;
      input.value = "";
      log.replaceChildren();
      showNotice(revoked ? "" : "Signed out here. To remove Edigator’s access, open your ChatGPT settings.");
      await refreshStatus();
    } catch (error) {
      showNotice(error.message, true);
      button.disabled = false;
    }
  }

  function appendMessage(role, text) {
    log.append(el("div", { class: `ai-message ${role}` }, text));
    log.scrollTop = log.scrollHeight;
  }

  async function submit() {
    const prompt = input.value.trim();
    if (!prompt || working) return;
    if (account?.state !== "connected") {
      working = true;
      send.disabled = true;
      input.value = "";
      suggestions.remove();
      appendMessage("user", prompt);
      try { appendMessage("assistant", await quick(prompt)); }
      catch (error) { appendMessage("assistant", `That didn’t work: ${error.message}`); }
      finally { working = false; send.disabled = false; }
      return;
    }
    working = true;
    turn = new AbortController();
    send.disabled = true;
    const signOut = connection.querySelector("button");
    signOut.disabled = true;
    const history = messages.slice(-12).map(({ role, content }) => ({ role, content: content.slice(0, 6000) }));
    input.value = "";
    suggestions.remove();
    appendMessage("user", prompt);
    showNotice("Reading your request…");
    let reconnect = false;
    try {
      const response = await fetch(`/api/ai/projects/${encodeURIComponent(projectId)}/turn`, {
        method: "POST", headers: { "content-type": "application/json" }, signal: turn.signal,
        body: JSON.stringify({ prompt, history, ...getSelection() }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw Object.assign(new Error(error.error ?? "AI Editor couldn’t start this request."), { status: response.status });
      }
      let answered = false;
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      try {
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += value;
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (!line) continue;
            const event = JSON.parse(line);
            if (event.type === "action") showNotice(`${event.label}…`);
            else if (event.type === "download") {
              log.append(el("a", { class: "btn ai-download", href: event.url, download: true }, "Download MP4"));
              log.scrollTop = log.scrollHeight;
            } else if (event.type === "error") throw Object.assign(new Error(event.error), { status: event.status });
            else if (event.type === "done") {
              appendMessage("assistant", event.text);
              messages.push({ role: "user", content: prompt }, { role: "assistant", content: event.text });
              if (messages.length > 12) messages.splice(0, messages.length - 12);
              answered = true;
              showNotice("");
            }
          }
        }
      } finally {
        reader.releaseLock();
      }
      if (!answered) throw new Error("AI Editor was interrupted. Check the timeline before you try again.");
    } catch (error) {
      if (disposed) return;
      reconnect = error.status === 401;
      if (!input.value) input.value = prompt;
      showNotice(error.message, true);
      if (error.status === 429) notice.append(" ", usage());
    } finally {
      working = false;
      send.disabled = false;
      signOut.disabled = false;
      turn = undefined;
      if (reconnect) showStatus({ ...account, state: "expired" });
    }
  }

  return {
    panel,
    open() { if (!working && !account) void refreshStatus(); input.focus(); },
    dispose() { disposed = true; turn?.abort(); },
  };
}
