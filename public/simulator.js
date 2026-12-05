const UNKNOWN_NUMBER = { name: "Unknown number", phone: "+15550199999" };

const memberSelect = requireElement("member", HTMLSelectElement);
const plannerLabel = requireElement("planner", HTMLElement);
const log = requireElement("log", HTMLOListElement);
const composer = requireElement("composer", HTMLFormElement);
const textInput = requireElement("text", HTMLInputElement);
const resendButton = requireElement("resend", HTMLButtonElement);
const examples = requireElement("examples", HTMLUListElement);

let lastMessage = null;

function requireElement(id, type) {
  const element = document.getElementById(id);
  if (!(element instanceof type)) throw new Error(`Missing #${id}`);
  return element;
}

function addBubble(kind, text) {
  const item = document.createElement("li");
  item.className = `bubble ${kind}`;
  item.textContent = text;
  log.append(item);
  log.scrollTop = log.scrollHeight;
}

async function loadMembers() {
  const response = await fetch("/api/members");
  const { planner, members } = await response.json();
  plannerLabel.textContent = planner === "claude" ? "Claude (tool use)" : "rule-based fallback (no API key set)";
  for (const member of [...members, UNKNOWN_NUMBER]) {
    const option = document.createElement("option");
    option.value = member.phone;
    option.textContent = `${member.name} (${member.phone})`;
    memberSelect.append(option);
  }
}

async function send(message, isResend) {
  addBubble(isResend ? "note" : "member", isResend ? `Resent "${message.text}" with id ${message.messageId}` : message.text);
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(message),
  });
  const result = await response.json();
  if (!response.ok) {
    addBubble("note", `Error ${response.status}: ${result.error}`);
    return;
  }
  if (result.duplicate) {
    addBubble("note", `Duplicate id, not processed again. Stored status: ${result.status}.`);
    return;
  }
  addBubble("club", result.reply);
}

composer.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = textInput.value.trim();
  if (text === "") return;
  textInput.value = "";
  lastMessage = { from: memberSelect.value, text, messageId: crypto.randomUUID() };
  resendButton.disabled = false;
  void send(lastMessage, false);
});

resendButton.addEventListener("click", () => {
  if (lastMessage) void send(lastMessage, true);
});

examples.addEventListener("click", (event) => {
  if (!(event.target instanceof HTMLButtonElement)) return;
  textInput.value = event.target.textContent ?? "";
  composer.requestSubmit();
});

memberSelect.addEventListener("change", () => {
  addBubble("note", `Now texting as ${memberSelect.selectedOptions[0]?.textContent ?? memberSelect.value}`);
});

void loadMembers();
