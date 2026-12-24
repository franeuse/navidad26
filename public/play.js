const socket = io();
const $ = (selector) => document.querySelector(selector);
const joinCard = $("#join-card");
const waitingCard = $("#waiting-card");
const gameView = $("#game-view");
const playerToast = $("#player-toast");
const AVATARS = ["🎅", "🤶", "🦌", "⛄", "🎄", "🎁", "🧝", "🍪", "🥂", "⭐", "🐧", "🧦"];
let currentName = "";
let currentAvatar = AVATARS[0];
let audioEnabled = false;
let gameState;
let toastTimer;
let timerInterval;

$("#avatar-grid").innerHTML = AVATARS.map((avatar, index) => `
  <button type="button" class="avatar-choice ${index === 0 ? "selected" : ""}" data-avatar="${avatar}" aria-label="Elegir avatar ${avatar}" aria-pressed="${index === 0}">
    <span>${avatar}</span>
  </button>`).join("");
document.querySelectorAll("[data-avatar]").forEach((button) => {
  button.addEventListener("click", () => {
    currentAvatar = button.dataset.avatar;
    document.querySelectorAll("[data-avatar]").forEach((choice) => {
      const selected = choice === button;
      choice.classList.toggle("selected", selected);
      choice.setAttribute("aria-pressed", String(selected));
    });
  });
});

$("#player-audio-toggle").addEventListener("click", togglePlayerAudio);
$("#join-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = $("#player-name").value.trim();
  if (!name) return;
  socket.emit("player:join", { name, avatar: currentAvatar });
});

socket.on("player:joined", ({ name, avatar }) => {
  currentName = name;
  currentAvatar = avatar;
  $("#welcome-name").textContent = name;
  $("#welcome-avatar").textContent = avatar;
  joinCard.hidden = true;
  waitingCard.hidden = false;
});

socket.on("player:error", (message) => { $("#join-error").textContent = message; });
socket.on("player:feedback", ({ message, kind }) => showToast(message, kind));
socket.on("play_sfx", playPlayerSfx);
socket.on("game:state", (state) => {
  gameState = state;
  $("#player-score").hidden = !currentName;
  $("#player-score").textContent = `${state.myPoints || 0} pts`;
  $("#waiting-count").textContent = state.players.filter((player) => player.online).length;
  if (!currentName) return;
  waitingCard.hidden = true;
  if (state.phase === "lobby") {
    gameView.hidden = true;
    waitingCard.hidden = false;
  } else {
    gameView.hidden = false;
    renderGame(state);
  }
});
socket.on("game:triviaCorrect", ({ name, avatar, points }) => {
  celebrate(75);
  showToast(`${avatar} ${name} respondió bien · +${points} pts`, "success");
});
socket.on("game:votingWinner", ({ winners }) => {
  celebrate(130);
  showToast(`👑 Votación ganada por ${winners.map((winner) => `${winner.avatar} ${winner.name}`).join(" · ")}`, "success");
});
socket.on("game:bingo", ({ name, avatar }) => {
  celebrate(220);
  showToast(`🎉 ¡${avatar} ${name} cantó BINGO! +1000 pts`, "success");
});
socket.on("connect", () => {
  if (currentName) socket.emit("player:join", { name: currentName, avatar: currentAvatar });
});

function renderGame(state) {
  clearInterval(timerInterval);
  if (state.phase === "trivia_question" || state.phase === "trivia_results") {
    gameView.innerHTML = renderTrivia(state);
    bindTrivia(state);
  } else if (state.phase === "voting_question" || state.phase === "voting_results") {
    gameView.innerHTML = renderVoting(state);
    bindVoting(state);
  } else if (state.phase === "bingo") {
    gameView.innerHTML = renderBingo(state);
    bindBingo(state);
  }
}

function renderTrivia(state) {
  const result = state.phase === "trivia_results";
  const trivia = state.trivia;
  if (!trivia) return "";
  const answered = state.myTriviaAnswer !== null;
  const letters = ["A", "B", "C", "D"];
  const options = trivia.options.map((option, index) => {
    const isCorrect = result && trivia.correctIndex === index;
    const isSelected = state.myTriviaAnswer === index;
    let status = "";
    if (isCorrect) status = "correct";
    else if (result && isSelected) status = "incorrect";
    else if (isSelected) status = "selected";
    return `<button type="button" class="answer-button ${status}" data-answer="${index}" ${answered || result ? "disabled" : ""}>
      <span class="answer-letter">${letters[index]}</span><span>${escapeHtml(option)}</span>${isCorrect ? "<b>✓</b>" : ""}
    </button>`;
  }).join("");
  const note = result
    ? `<div class="results-note">${answered ? (state.myTriviaAnswer === trivia.correctIndex ? "¡Bien ahí! La respuesta era correcta." : `La respuesta correcta era ${escapeHtml(trivia.options[trivia.correctIndex])}.`) : `La respuesta correcta era ${escapeHtml(trivia.options[trivia.correctIndex])}.`} ¡A seguir jugando!</div>`
    : answered ? '<div class="results-note">Respuesta guardada. ¡Esperá al resto!</div>' : '<p class="feedback-line"></p>';
  const timer = !result && !answered ? '<div class="timer-track"><span id="timer-fill"></span></div>' : "";
  return `<article class="game-card">
    <p class="game-overline">TRIVIA · PREGUNTA ${state.triviaIndex + 1} DE ${state.triviaTotal}</p>
    ${trivia.image ? `<img class="mobile-question-image" src="${escapeHtml(trivia.image)}" alt="" onerror="this.hidden=true">` : ""}
    <h1>${escapeHtml(trivia.question)}</h1>${timer}<div class="mobile-options">${options}</div>${note}
  </article>`;
}

function bindTrivia(state) {
  document.querySelectorAll("[data-answer]").forEach((button) => {
    button.addEventListener("click", () => socket.emit("player:answerTrivia", Number(button.dataset.answer)));
  });
  const fill = $("#timer-fill");
  if (fill && state.questionStartedAt) {
    const duration = 30000;
    const update = () => {
      const remaining = Math.max(0, 1 - (Date.now() - state.questionStartedAt) / duration);
      fill.style.transform = `scaleX(${remaining})`;
    };
    update();
    timerInterval = setInterval(update, 500);
  }
}

function renderVoting(state) {
  const result = state.phase === "voting_results";
  const people = state.players.filter((player) => player.online);
  const chosen = state.myVote !== null;
  const candidates = people.map((player) => `<button type="button" class="vote-person ${state.myVote === player.id ? "selected" : ""}" data-vote="${escapeHtml(player.id)}" ${chosen || result ? "disabled" : ""}>
    <span class="vote-initial">${escapeHtml(player.avatar)}</span><span>${escapeHtml(player.name)}</span>${state.myVote === player.id ? '<span class="vote-check">✓</span>' : ""}
  </button>`).join("");
  let note = "";
  if (result) {
    const winners = state.votingResults?.winners || [];
    note = winners.length
      ? `<div class="results-note">La familia eligió a <strong>${winners.map((winner) => `${escapeHtml(winner.avatar)} ${escapeHtml(winner.name)}`).join(" y ")}</strong>. ${state.myVote && winners.some((winner) => winner.id === state.myVote) ? "¡Coincidiste! Sumaste 100 puntos." : "¡A por la próxima!"}</div>`
      : '<div class="results-note">No hubo votos en esta ronda. ¡A por la próxima!</div>';
  } else {
    note = chosen ? '<div class="results-note">Voto registrado. ¡Esperá al resto!</div>' : '<p class="feedback-line"></p>';
  }
  return `<article class="game-card"><p class="game-overline">VOTACIÓN · PREGUNTA ${state.votingIndex + 1} DE ${state.votingTotal}</p>
    <h1>${escapeHtml(state.voting.question)}</h1><div class="mobile-options">${candidates || '<p class="muted">Esperando a que se sumen jugadores…</p>'}</div>${note}</article>`;
}

function bindVoting(state) {
  document.querySelectorAll("[data-vote]").forEach((button) => {
    button.addEventListener("click", () => socket.emit("player:vote", button.dataset.vote));
  });
}

function renderBingo(state) {
  if (state.bingoWinner) {
    return `<article class="game-card winner-note"><div class="winner-emoji">🎉</div><p class="game-overline">¡TENEMOS BINGO!</p><h2>${escapeHtml(state.bingoWinner)}</h2><p class="muted">¡Gracias por jugar! Mirá el ranking en la pantalla grande.</p></article>`;
  }
  if (!state.bingoCard) {
    return '<article class="game-card"><p class="game-overline">BINGO NAVIDEÑO</p><h1>¡Preparando tu cartón!</h1><p class="muted">Esperá un momento y ya vas a poder jugar.</p></article>';
  }
  const called = new Set(state.calledItems);
  const marked = new Set(state.bingoCard.marked);
  const cells = state.bingoCard.items.map((item, index) => {
    const hasBeenCalled = called.has(item);
    return `<button type="button" class="bingo-cell ${hasBeenCalled ? "called" : ""} ${marked.has(item) ? "marked" : ""}" data-cell="${index}" ${hasBeenCalled ? "" : "disabled"}>${escapeHtml(item)}${marked.has(item) ? " ✅" : ""}</button>`;
  }).join("");
  return `<article class="game-card"><p class="game-overline">BINGO NAVIDEÑO</p><h1>¡Marcá lo que ya salió!</h1>
    <p class="muted">Tocá un casillero cuando escuches esa situación. Marcá los 9 para cantar bingo.</p>
    <p class="called-summary">Bolillas que salieron: <strong>${state.calledItems.length}</strong></p>
    <div class="bingo-card-grid">${cells}</div>
    <button class="button bingo-button" id="call-bingo" type="button">📣 ¡BINGO!</button>
    <p class="feedback-line"></p>
  </article>`;
}

function bindBingo(state) {
  document.querySelectorAll("[data-cell]").forEach((button) => {
    button.addEventListener("click", () => socket.emit("player:toggleBingo", Number(button.dataset.cell)));
  });
  $("#call-bingo")?.addEventListener("click", () => socket.emit("player:callBingo"));
}

function showToast(message, kind) {
  playerToast.textContent = message;
  playerToast.classList.toggle("error", kind === "error");
  playerToast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => playerToast.classList.remove("visible"), 2600);
}

async function togglePlayerAudio() {
  const button = $("#player-audio-toggle");
  try {
    if (audioEnabled) {
      audioEnabled = false;
      window.NavarAudio.disable();
    } else {
      audioEnabled = await window.NavarAudio.enable();
      if (audioEnabled) vibrate(25);
    }
  } catch (error) {
    console.warn("No se pudo cambiar el audio del celular:", error);
    audioEnabled = false;
    showToast("El audio no está disponible en este navegador.", "error");
  }
  button.textContent = audioEnabled ? "🔔 On" : "🔇 Off";
  button.setAttribute("aria-label", audioEnabled ? "Desactivar sonido y vibración" : "Activar sonido y vibración opcional");
  button.setAttribute("aria-pressed", String(audioEnabled));
}

function playPlayerSfx(effect) {
  if (!audioEnabled) return;
  try {
    window.NavarAudio.play(effect);
    if (effect === "buzzer") vibrate([70, 45, 70]);
    else if (effect === "fanfare" || effect === "podium") vibrate([35, 40, 55]);
    else if (effect === "correct" || effect === "reveal") vibrate(40);
  } catch (error) {
    console.warn("No se pudo reproducir el sonido del celular:", error);
  }
}

function vibrate(pattern) {
  try {
    if (typeof navigator.vibrate === "function") navigator.vibrate(pattern);
  } catch (error) {
    console.warn("No se pudo activar la vibración:", error);
  }
}

function celebrate(particleCount) {
  if (typeof window.confetti !== "function") return;
  window.confetti({
    particleCount,
    spread: 72,
    startVelocity: 35,
    origin: { y: 0.72 },
    colors: ["#e63946", "#ffd166", "#ffffff", "#71d28b"]
  });
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}
