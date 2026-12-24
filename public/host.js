const socket = io();
const $ = (selector) => document.querySelector(selector);
const stageTitle = $("#stage-title");
const phaseLabel = $("#phase-label");
const roundChip = $("#round-chip");
const stageContent = $("#stage-content");
const nextButton = $("#next-step");
const resultsButton = $("#show-results");
const drawButton = $("#draw-bingo");
const rankingButton = $("#show-ranking");
const hostAudioButton = $("#host-audio-toggle");
const musicButton = $("#music-toggle");
const controlHint = $("#control-hint");
const hostToast = $("#host-toast");
let latestState;
let toastTimer;
let showRanking = false;
let audioEnabled = false;
let musicEnabled = false;

$("#join-url").textContent = `${location.origin}/play`;
socket.emit("host:register");
socket.on("game:state", render);
socket.on("play_sfx", playSfx);
socket.on("game:bingo", ({ name }) => {
  showRanking = false;
  $("#winner-name").textContent = name;
  $("#celebration").hidden = false;
  celebrate(220);
});
socket.on("game:triviaCorrect", ({ name, avatar, points }) => {
  showToast(`${avatar} ${name} respondió bien · +${points} pts`);
  celebrate(90);
});
socket.on("game:votingWinner", ({ winners }) => {
  if (winners.length) {
    showToast(`👑 Votación ganada por ${winners.map((winner) => `${winner.avatar} ${winner.name}`).join(" · ")}`);
    celebrate(160);
  }
});

nextButton.addEventListener("click", () => socket.emit("host:next"));
resultsButton.addEventListener("click", () => socket.emit("host:showResults"));
drawButton.addEventListener("click", () => socket.emit("host:drawBingo"));
rankingButton.addEventListener("click", () => {
  showRanking = !showRanking;
  if (showRanking) playSfx("podium");
  if (latestState) render(latestState);
});
hostAudioButton.addEventListener("click", toggleHostAudio);
musicButton.addEventListener("click", toggleMusic);
$("#manual-roll").addEventListener("click", () => playSfx("roll"));
$("#manual-fanfare").addEventListener("click", () => playSfx("fanfare"));
$("#manual-buzzer").addEventListener("click", () => playSfx("buzzer"));
$("#reset-game").addEventListener("click", () => {
  if (window.confirm("¿Reiniciar la partida? Se borrarán los puntos y las respuestas.")) {
    showRanking = false;
    socket.emit("host:reset");
    $("#celebration").hidden = true;
    showToast("Partida reiniciada");
  }
});
$("#close-celebration").addEventListener("click", () => { $("#celebration").hidden = true; });
renderAudioControls();

function render(state) {
  latestState = state;
  renderPlayers(state.players);
  renderRanking(state.players);
  renderStage(state);
  renderControls(state);
}

function renderPlayers(players) {
  $("#player-count").textContent = players.filter((player) => player.online).length;
  const list = $("#player-list");
  const ordered = [...players].sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
  list.innerHTML = ordered.length ? ordered.map((player) => `
    <li class="player-row ${player.online ? "" : "offline"}">
      <span class="player-avatar">${escapeHtml(player.avatar)}</span>
      <span class="player-name">${escapeHtml(player.name)}</span>
      <span class="player-state">${player.online ? "EN JUEGO" : "FUERA"}</span>
    </li>`).join("") : '<li class="empty-state">Todavía no se sumó nadie.</li>';
}

function renderRanking(players) {
  const list = $("#ranking-list");
  const ranked = [...players].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  list.innerHTML = ranked.length ? ranked.map((player, index) => `
    <li class="rank-row">
      <span class="rank-position">${medalFor(index)}</span>
      <span class="rank-avatar">${escapeHtml(player.avatar)}</span>
      <span class="rank-name">${escapeHtml(player.name)}</span>
      <span class="rank-points">${player.score} pts</span>
    </li>`).join("") : '<li class="empty-state">El ranking aparece al jugar.</li>';
}

function renderControls(state) {
  const inQuestion = state.phase === "trivia_question" || state.phase === "voting_question";
  rankingButton.textContent = showRanking ? "✕ Cerrar Ranking" : "🏆 Mostrar Ranking";
  renderAudioControls();
  resultsButton.disabled = !inQuestion;
  drawButton.hidden = state.phase !== "bingo";
  drawButton.disabled = Boolean(state.bingoWinner) || state.calledItems.length >= state.bingoItemTotal;
  nextButton.hidden = state.phase === "bingo";
  nextButton.disabled = inQuestion || state.phase === "bingo";
  if (state.phase === "lobby") {
    nextButton.innerHTML = "Empezar juego <span>→</span>";
    controlHint.textContent = "Cuando estén todos, empezá con la primera pregunta.";
  } else if (state.phase === "trivia_question" || state.phase === "voting_question") {
    nextButton.innerHTML = "Esperando resultados";
    controlHint.textContent = "Cuando todos hayan respondido, mostrales el resultado.";
  } else if (state.phase === "trivia_results") {
    nextButton.innerHTML = state.triviaIndex + 1 < state.triviaTotal ? "Siguiente pregunta <span>→</span>" : "Ir a votación <span>→</span>";
    controlHint.textContent = "Revisen la respuesta y sigan cuando estén listos.";
  } else if (state.phase === "voting_results") {
    nextButton.innerHTML = state.votingIndex + 1 < state.votingTotal ? "Siguiente votación <span>→</span>" : "Empezar Bingo <span>→</span>";
    controlHint.textContent = "Quienes acertaron suman 100 puntos.";
  } else if (state.phase === "bingo") {
    controlHint.textContent = state.bingoWinner ? "¡Bingo! La partida terminó." : "Sacá una bolilla y esperá el grito de ¡Bingo!";
  }
}

async function toggleHostAudio() {
  try {
    if (audioEnabled) {
      audioEnabled = false;
      musicEnabled = false;
      window.NavarAudio.disable();
    } else {
      audioEnabled = await window.NavarAudio.enable();
      if (!audioEnabled) showToast("El navegador no pudo activar el audio.");
    }
    renderAudioControls();
  } catch (error) {
    console.warn("No se pudo cambiar el audio del host:", error);
    audioEnabled = false;
    musicEnabled = false;
    renderAudioControls();
    showToast("El audio no está disponible en este navegador.");
  }
}

function toggleMusic() {
  if (!audioEnabled) return;
  try {
    musicEnabled = !musicEnabled;
    if (!window.NavarAudio.setMusic(musicEnabled)) musicEnabled = false;
    renderAudioControls();
  } catch (error) {
    console.warn("No se pudo cambiar la música:", error);
    musicEnabled = false;
    renderAudioControls();
  }
}

function renderAudioControls() {
  hostAudioButton.textContent = audioEnabled ? "🔇 Silenciar sonido" : "🔊 Activar sonido";
  hostAudioButton.setAttribute("aria-pressed", String(audioEnabled));
  musicButton.textContent = `🎵 Música de fondo: ${musicEnabled ? "encendida" : "apagada"}`;
  musicButton.disabled = !audioEnabled;
  musicButton.setAttribute("aria-pressed", String(musicEnabled));
  document.querySelectorAll(".sound-effect-button").forEach((button) => {
    button.disabled = !audioEnabled;
  });
}

function playSfx(effect) {
  if (!audioEnabled) return;
  try {
    window.NavarAudio.play(effect);
  } catch (error) {
    console.warn("No se pudo reproducir el sonido del host:", error);
  }
}

function renderStage(state) {
  $("#called-card").hidden = state.phase !== "bingo";
  if (showRanking) {
    phaseLabel.textContent = "PUNTAJE EN VIVO";
    stageTitle.textContent = "¡Así viene la competencia!";
    roundChip.textContent = state.bingoWinner ? "PODIO FINAL" : "RANKING";
    stageContent.innerHTML = rankingStage(state.players);
    return;
  }
  if (state.phase === "lobby") {
    phaseLabel.textContent = "LA FIESTA EMPIEZA ACÁ";
    stageTitle.textContent = "¡Que empiece la Navidad!";
    roundChip.textContent = "SALA ABIERTA";
    stageContent.innerHTML = `
      <div class="welcome-layout">
        <div class="welcome-copy">
          <p class="lead">Escaneá el QR, sumate desde el celular y preparate para jugar en familia.</p>
          <div class="join-address"><span>Entrá desde tu celular</span><strong>${escapeHtml(`${location.origin}/play`)}</strong></div>
        </div>
        <div class="qr-card"><img src="/qr.svg" alt="Código QR para entrar al juego"><span>APUNTÁ LA CÁMARA PARA JUGAR</span></div>
        <div class="lobby-players">
          <p class="eyebrow">${state.players.filter((player) => player.online).length ? "YA ESTÁN EN LA FIESTA" : "LA MESA SE ESTÁ ARMANDO"}</p>
          <div class="lobby-player-cards">${state.players.filter((player) => player.online).map((player) => `
            <div class="lobby-player-card"><span>${escapeHtml(player.avatar)}</span><strong>${escapeHtml(player.name)}</strong></div>
          `).join("") || '<span class="lobby-empty">Los jugadores van a aparecer acá</span>'}</div>
        </div>
      </div>`;
  } else if (state.phase.startsWith("trivia")) {
    const result = state.phase === "trivia_results";
    phaseLabel.textContent = result ? "RESPUESTAS" : "TRIVIA NAVIDEÑA";
    stageTitle.textContent = result ? "¡Veamos cómo les fue!" : "¿Quién sabe más de Navidad?";
    roundChip.textContent = `PREGUNTA ${state.triviaIndex + 1} DE ${state.triviaTotal}`;
    stageContent.innerHTML = triviaStage(state, result);
  } else if (state.phase.startsWith("voting")) {
    const result = state.phase === "voting_results";
    phaseLabel.textContent = result ? "RESULTADO DE LA VOTACIÓN" : "VOTACIÓN FAMILIAR";
    stageTitle.textContent = result ? "¡La familia decidió!" : "¿A quién elegimos?";
    roundChip.textContent = `VOTACIÓN ${state.votingIndex + 1} DE ${state.votingTotal}`;
    stageContent.innerHTML = votingStage(state, result);
  } else {
    phaseLabel.textContent = "BINGO NAVIDEÑO";
    stageTitle.textContent = state.bingoWinner ? "¡Hay ganador!" : "¡Ojo con las bolillas!";
    roundChip.textContent = `${state.calledItems.length} DE ${state.bingoItemTotal} BOLILLAS`;
    stageContent.innerHTML = bingoStage(state);
    $("#called-count").textContent = state.calledItems.length;
    $("#called-items").innerHTML = state.calledItems.length
      ? [...state.calledItems].reverse().map((item) => `<span class="called-item">${escapeHtml(item)}</span>`).join("")
      : '<span class="empty-state">Todavía no salieron bolillas.</span>';
  }
}

function triviaStage(state, result) {
  const question = state.trivia;
  const counts = state.triviaResults?.counts || [];
  const total = result ? state.triviaResults?.responses || 0 : state.triviaResponses || 0;
  const options = question.options.map((option, index) => {
    const count = counts[index] || 0;
    const correct = result && index === question.correctIndex;
    return `<div>
      <div class="tv-option ${correct ? "correct" : ""}"><span class="option-letter">${String.fromCharCode(65 + index)}</span><span>${escapeHtml(option)}</span>${correct ? "<b>✓</b>" : ""}</div>
      ${result ? `<div class="result-bar"><span style="width:${total ? Math.round(count / total * 100) : 0}%"></span></div><small>${count} ${count === 1 ? "respuesta" : "respuestas"}</small>` : ""}
    </div>`;
  }).join("");
  const correctPlayers = state.triviaResults?.correctPlayers || [];
  const rankChanges = state.triviaResults?.rankChanges || [];
  const photo = question.image ? `<figure class="question-photo">
    <img class="question-image" src="${escapeHtml(question.image)}" alt="" onerror="this.closest('figure').hidden=true">
    ${result && question.imageCaption ? `<figcaption class="question-photo-caption">${escapeHtml(question.imageCaption)}</figcaption>` : ""}
  </figure>` : "";
  const resultDetails = result ? `<div class="trivia-result-details">
    <section><p class="eyebrow">RESPONDIERON BIEN</p>
      ${correctPlayers.length
        ? `<div class="result-player-list">${correctPlayers.map((player) => `<span class="result-player">${escapeHtml(player.avatar)} ${escapeHtml(player.name)} <b>+${player.points}</b></span>`).join("")}</div>`
        : '<p class="result-empty">Esta vez nadie sumó puntos.</p>'}
    </section>
    ${rankChanges.length ? `<section class="rank-up-list"><p class="eyebrow">SUBIERON EN EL RANKING</p>${rankChanges.map((player) => `<span class="rank-up-item">${escapeHtml(player.avatar)} ${escapeHtml(player.name)} <b>↑ ${player.from}º → ${player.to}º</b></span>`).join("")}</section>` : ""}
  </div>` : "";
  return `<div class="question-stage">
    <p class="question-meta">${result ? `RESPONDIERON ${total}` : `${total} RESPUESTAS · MÁS RÁPIDO, MÁS PUNTOS`}</p>
    ${photo}
    <h2>${escapeHtml(question.question)}</h2>
    <div class="tv-options">${options}</div>
    ${resultDetails}
  </div>`;
}

function votingStage(state, result) {
  let results = "";
  if (result) {
    const totals = state.votingResults?.totals || [];
    const winners = state.votingResults?.winners || [];
    results = totals.length ? `<div class="voting-results">${totals.sort((a, b) => b.votes - a.votes).map((person) => {
      const winner = winners.some((entry) => entry.id === person.id);
      return `<div class="vote-result ${winner ? "winner" : ""}">
        <div class="vote-result-person"><span>${escapeHtml(person.avatar)}</span><strong>${escapeHtml(person.name)} ${winner ? "👑" : ""}</strong></div>
        <div class="vote-result-score"><b>${person.votes}</b><small>${person.votes === 1 ? "voto" : "votos"} · ${person.percent}%</small>
          <div class="vote-bar"><span class="${winner ? "vote-bar-winner" : ""}" style="width:${person.percent}%"></span></div>
        </div>
      </div>`;
    }
    ).join("")}</div><p class="question-meta" style="margin-top:16px">${state.votingResults.responses} VOTOS · +100 PTS A QUIENES COINCIDIERON</p>`
      : '<p class="empty-state">No hubo votos en esta ronda.</p>';
  } else {
    results = `<p class="lead">Votos recibidos: ${state.votingResponses || 0}</p>`;
  }
  return `<div class="question-stage"><p class="question-meta">${result ? "RESULTADO" : "TODOS PUEDEN ELEGIR"}</p><h2>${escapeHtml(state.voting.question)}</h2>${results}</div>`;
}

function bingoStage(state) {
  if (state.bingoWinner) {
    return `<div class="final-podium">
      <p class="eyebrow">🎉 ${escapeHtml(state.bingoWinner)} CANTÓ BINGO 🎉</p>
      <h2>Podio final</h2>
      ${podiumMarkup(state.finalPodium || [])}
    </div>`;
  }
  const latest = state.calledItems[state.calledItems.length - 1];
  return `<div class="bingo-tv">
    <div class="bingo-ball">${state.calledItems.length || "🎄"}</div>
    <p class="eyebrow">${latest ? "ACABA DE SALIR" : "PREPARADOS, LISTOS…"}</p>
    <h2>${latest ? escapeHtml(latest) : "¡Que empiece el Bingo!"}</h2>
    <div class="bingo-call-list">${state.calledItems.slice(0, -1).reverse().map((item) => `<span class="bingo-call-tag">${escapeHtml(item)}</span>`).join("")}</div>
  </div>`;
}

function rankingStage(players) {
  const ranked = [...players].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return `<div class="tv-ranking">${ranked.length
    ? ranked.map((player, index) => `<div class="tv-rank-row rank-place-${Math.min(index + 1, 3)}">
      <span class="tv-rank-medal">${medalFor(index)}</span><span class="tv-rank-avatar">${escapeHtml(player.avatar)}</span>
      <strong>${escapeHtml(player.name)}</strong><b>${player.score}<small> pts</small></b>
    </div>`).join("")
    : '<p class="lead">Todavía no hay jugadores en el ranking.</p>'}</div>`;
}

function podiumMarkup(players) {
  const medals = ["🥇", "🥈", "🥉"];
  return `<div class="podium-players">${players.length
    ? players.map((player, index) => `<div class="podium-player podium-place-${index + 1}">
      <span class="podium-medal">${medals[index]}</span><span class="podium-avatar">${escapeHtml(player.avatar)}</span>
      <strong>${escapeHtml(player.name)}</strong><b>${player.score}<small> pts</small></b>
    </div>`).join("")
    : '<p class="result-empty">No hubo puntajes para mostrar.</p>'}</div>`;
}

function medalFor(index) {
  return ["🥇", "🥈", "🥉"][index] || `${index + 1}`;
}

function celebrate(particleCount) {
  if (typeof window.confetti !== "function") return;
  window.confetti({
    particleCount,
    spread: 78,
    startVelocity: 42,
    origin: { y: 0.62 },
    colors: ["#e63946", "#ffd166", "#ffffff", "#71d28b"]
  });
}

function showToast(message) {
  hostToast.textContent = message;
  hostToast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => hostToast.classList.remove("visible"), 2200);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}
