const path = require("path");
const http = require("http");
const express = require("express");
const { Server } = require("socket.io");
const QRCode = require("qrcode");
const gameData = require("./data/gameData");

const app = express();
const httpServer = http.createServer(app);
const io = new Server(httpServer);
const PORT = process.env.PORT || 3000;
const TRIVIA_DURATION_MS = 30_000;
const PLAYER_AVATARS = new Set(["🎅", "🤶", "🦌", "⛄", "🎄", "🎁", "🧝", "🍪", "🥂", "⭐", "🐧", "🧦"]);

app.set("trust proxy", 1);
app.use(express.static(path.join(__dirname, "public")));
app.get("/", (_req, res) => res.redirect("/host"));
app.get("/host", (_req, res) => res.sendFile(path.join(__dirname, "public", "host.html")));
app.get("/play", (_req, res) => res.sendFile(path.join(__dirname, "public", "play.html")));
app.get("/qr.svg", async (req, res, next) => {
  try {
    const joinUrl = `${req.protocol}://${req.get("host")}/play`;
    const svg = await QRCode.toString(joinUrl, {
      type: "svg",
      errorCorrectionLevel: "M",
      margin: 1,
      width: 240,
      color: { dark: "#102019", light: "#ffffff" }
    });
    res.type("image/svg+xml").send(svg);
  } catch (error) {
    next(error);
  }
});

const initialState = () => ({
  phase: "lobby",
  triviaIndex: 0,
  votingIndex: 0,
  questionStartedAt: null,
  calledItems: [],
  bingoWinner: null,
  finalPodium: null,
  triviaResults: null,
  votingResults: null,
  triviaRankBefore: {}
});

let state = initialState();
const players = new Map();
const triviaVotes = new Map();
const playerVotes = new Map();
let triviaCountdownTimers = [];
let lastJoinSoundAt = 0;

function emitSfx(effect, audience = "all") {
  if (audience === "host") {
    for (const socket of io.sockets.sockets.values()) {
      if (socket.data.role === "host") socket.emit("play_sfx", effect);
    }
  } else if (audience === "all") {
    io.emit("play_sfx", effect);
  }
}

function clearTriviaCountdown() {
  triviaCountdownTimers.forEach(clearTimeout);
  triviaCountdownTimers = [];
}

function playerList() {
  return [...players.values()].map(({ id, name, avatar, score, online }) => ({
    id, name, avatar, score, online
  }));
}

function rankedPlayers() {
  return playerList().sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
}

function createBingoCard() {
  const shuffled = [...gameData.bingoItems];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, 9);
}

function gameSnapshot(forHost, playerId) {
  const player = players.get(playerId);
  const trivia = gameData.trivia[state.triviaIndex] || null;
  const voting = gameData.votacion[state.votingIndex] || null;
  const showTriviaAnswer = forHost || state.phase === "trivia_results";
  const revealTriviaCaption = forHost && state.phase === "trivia_results";
  const currentTrivia = trivia && {
    question: trivia.question,
    image: trivia.image,
    options: trivia.options,
    ...(revealTriviaCaption ? { imageCaption: trivia.imageCaption || null } : {}),
    ...(showTriviaAnswer ? { correctIndex: trivia.correctIndex } : {})
  };
  const currentPlayerVote = playerVotes.get(state.votingIndex);
  const card = player && player.bingoCard ? {
    items: player.bingoCard,
    marked: [...player.bingoMarked]
  } : null;

  return {
    phase: state.phase,
    triviaIndex: state.triviaIndex,
    triviaTotal: gameData.trivia.length,
    votingIndex: state.votingIndex,
    votingTotal: gameData.votacion.length,
    questionStartedAt: state.questionStartedAt,
    triviaResponses: triviaVotes.get(state.triviaIndex)?.size || 0,
    votingResponses: playerVotes.get(state.votingIndex)?.size || 0,
    trivia: currentTrivia,
    voting,
    triviaResults: state.triviaResults,
    votingResults: state.votingResults,
    calledItems: state.calledItems,
    bingoItemTotal: gameData.bingoItems.length,
    bingoWinner: state.bingoWinner,
    finalPodium: state.finalPodium,
    players: playerList(),
    myPoints: player ? player.score : 0,
    myTriviaAnswer: triviaVotes.get(state.triviaIndex)?.get(playerId)?.choice ?? null,
    myVote: currentPlayerVote?.get(playerId) ?? null,
    bingoCard: card
  };
}

function publishState() {
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.role === "host") {
      socket.emit("game:state", gameSnapshot(true, null));
    } else if (socket.data.role === "player") {
      socket.emit("game:state", gameSnapshot(false, socket.id));
    }
  }
}

function beginTriviaQuestion() {
  clearTriviaCountdown();
  state.phase = "trivia_question";
  state.questionStartedAt = Date.now();
  state.triviaResults = null;
  state.triviaRankBefore = Object.fromEntries(
    rankedPlayers().map((entry, index) => [entry.id, index + 1])
  );
  emitSfx("question");
  [4, 3, 2, 1].forEach((secondsLeft) => {
    const timer = setTimeout(() => {
      if (state.phase === "trivia_question") emitSfx("tick");
    }, TRIVIA_DURATION_MS - secondsLeft * 1000);
    triviaCountdownTimers.push(timer);
  });
}

function beginVotingQuestion() {
  clearTriviaCountdown();
  state.phase = "voting_question";
  state.votingResults = null;
  emitSfx("question");
}

function startBingo() {
  clearTriviaCountdown();
  state.phase = "bingo";
  state.calledItems = [];
  state.bingoWinner = null;
  emitSfx("question");
  for (const player of players.values()) {
    player.bingoCard = player.online ? createBingoCard() : null;
    player.bingoMarked = new Set();
  }
}

function resetGame() {
  clearTriviaCountdown();
  state = initialState();
  triviaVotes.clear();
  playerVotes.clear();
  for (const player of players.values()) {
    player.score = 0;
    player.bingoCard = null;
    player.bingoMarked = new Set();
  }
}

function hostOnly(socket, action) {
  if (socket.data.role !== "host") return;
  action();
  publishState();
}

io.on("connection", (socket) => {
  socket.on("host:register", () => {
    socket.data.role = "host";
    socket.emit("game:state", gameSnapshot(true, null));
  });

  socket.on("player:join", (payload) => {
    const name = typeof payload?.name === "string" ? payload.name.trim().replace(/\s+/g, " ") : "";
    const avatar = typeof payload?.avatar === "string" ? payload.avatar : "";
    if (!name || name.length > 24 || !PLAYER_AVATARS.has(avatar)) {
      socket.emit("player:error", "Elegí un avatar y escribí un nombre de hasta 24 caracteres.");
      return;
    }
    socket.data.role = "player";
    players.set(socket.id, {
      id: socket.id,
      name,
      avatar,
      score: 0,
      online: true,
      bingoCard: state.phase === "bingo" ? createBingoCard() : null,
      bingoMarked: new Set()
    });
    if (state.phase === "trivia_question") {
      state.triviaRankBefore[socket.id] = rankedPlayers().findIndex((player) => player.id === socket.id) + 1;
    }
    socket.emit("player:joined", { name, avatar });
    const now = Date.now();
    if (now - lastJoinSoundAt >= 800) {
      emitSfx("join", "host");
      lastJoinSoundAt = now;
    }
    publishState();
  });

  socket.on("player:answerTrivia", (choice) => {
    if (socket.data.role !== "player" || state.phase !== "trivia_question") return;
    const player = players.get(socket.id);
    const question = gameData.trivia[state.triviaIndex];
    if (!player || !question || !Number.isInteger(choice) || choice < 0 || choice >= question.options.length) return;

    let answers = triviaVotes.get(state.triviaIndex);
    if (!answers) {
      answers = new Map();
      triviaVotes.set(state.triviaIndex, answers);
    }
    if (answers.has(socket.id)) return;
    const elapsed = Math.max(0, Date.now() - state.questionStartedAt);
    const points = choice === question.correctIndex
      ? 500 + Math.round(500 * (1 - Math.min(elapsed, TRIVIA_DURATION_MS) / TRIVIA_DURATION_MS))
      : 0;
    answers.set(socket.id, { choice, points });
    player.score += points;
    if (points > 0) {
      emitSfx("correct");
      io.emit("game:triviaCorrect", {
        id: player.id,
        name: player.name,
        avatar: player.avatar,
        points
      });
    }
    socket.emit("player:feedback", {
      message: choice === question.correctIndex ? `¡Correcto! +${points} puntos` : "¡Respuesta guardada!",
      kind: choice === question.correctIndex ? "success" : "neutral"
    });
    publishState();
  });

  socket.on("player:vote", (targetId) => {
    if (socket.data.role !== "player" || state.phase !== "voting_question") return;
    const target = players.get(targetId);
    if (!target || !target.online) return;
    let votes = playerVotes.get(state.votingIndex);
    if (!votes) {
      votes = new Map();
      playerVotes.set(state.votingIndex, votes);
    }
    if (votes.has(socket.id)) return;
    votes.set(socket.id, targetId);
    socket.emit("player:feedback", { message: "¡Voto registrado!", kind: "success" });
    publishState();
  });

  socket.on("player:toggleBingo", (cellIndex) => {
    if (socket.data.role !== "player" || state.phase !== "bingo") return;
    const player = players.get(socket.id);
    if (!player || !player.bingoCard || !Number.isInteger(cellIndex) || cellIndex < 0 || cellIndex > 8) return;
    const item = player.bingoCard[cellIndex];
    if (!state.calledItems.includes(item)) return;
    if (player.bingoMarked.has(item)) player.bingoMarked.delete(item);
    else player.bingoMarked.add(item);
    publishState();
  });

  socket.on("player:callBingo", () => {
    if (socket.data.role !== "player" || state.phase !== "bingo") return;
    const player = players.get(socket.id);
    if (!player || !player.bingoCard) return;
    const valid = player.bingoCard.every((item) =>
      player.bingoMarked.has(item) && state.calledItems.includes(item)
    );
    if (!valid) {
      emitSfx("buzzer", "host");
      socket.emit("play_sfx", "buzzer");
      socket.emit("player:feedback", {
        message: "Todavía faltan casilleros: marcá los 9 que ya salieron.",
        kind: "error"
      });
      return;
    }
    if (state.bingoWinner) {
      socket.emit("player:feedback", { message: "¡Ya tenemos un ganador!", kind: "neutral" });
      return;
    }
    state.bingoWinner = player.name;
    player.score += 1000;
    state.finalPodium = rankedPlayers().slice(0, 3);
    emitSfx("fanfare");
    io.emit("game:bingo", { name: player.name, avatar: player.avatar });
    publishState();
  });

  socket.on("host:next", () => hostOnly(socket, () => {
    if (state.phase === "lobby") beginTriviaQuestion();
    else if (state.phase === "trivia_results") {
      if (state.triviaIndex + 1 < gameData.trivia.length) {
        state.triviaIndex += 1;
        beginTriviaQuestion();
      } else {
        state.votingIndex = 0;
        beginVotingQuestion();
      }
    } else if (state.phase === "voting_results") {
      if (state.votingIndex + 1 < gameData.votacion.length) {
        state.votingIndex += 1;
        beginVotingQuestion();
      } else {
        startBingo();
      }
    }
  }));

  socket.on("host:showResults", () => hostOnly(socket, () => {
    if (state.phase === "trivia_question") {
      const questionAnswers = triviaVotes.get(state.triviaIndex) || new Map();
      const counts = gameData.trivia[state.triviaIndex].options.map((_, index) =>
        [...questionAnswers.values()].filter((answer) => answer.choice === index).length
      );
      const ranked = rankedPlayers();
      const currentRanks = new Map(ranked.map((player, index) => [player.id, index + 1]));
      const correctPlayers = [...questionAnswers.entries()]
        .filter(([, answer]) => answer.choice === gameData.trivia[state.triviaIndex].correctIndex)
        .map(([id, answer]) => {
          const player = players.get(id);
          return player ? {
            id,
            name: player.name,
            avatar: player.avatar,
            points: answer.points
          } : null;
        })
        .filter(Boolean);
      const rankChanges = correctPlayers
        .map((entry) => {
          const from = state.triviaRankBefore[entry.id];
          const to = currentRanks.get(entry.id);
          return from && to < from ? { ...entry, from, to } : null;
        })
        .filter(Boolean);
      state.triviaResults = {
        counts,
        correctIndex: gameData.trivia[state.triviaIndex].correctIndex,
        responses: questionAnswers.size,
        correctPlayers,
        rankChanges
      };
      state.phase = "trivia_results";
      clearTriviaCountdown();
      emitSfx("reveal");
    } else if (state.phase === "voting_question") {
      const votes = playerVotes.get(state.votingIndex) || new Map();
      const totals = new Map();
      for (const targetId of votes.values()) totals.set(targetId, (totals.get(targetId) || 0) + 1);
      const maxVotes = Math.max(0, ...totals.values());
      const winners = maxVotes > 0
        ? [...totals.entries()].filter(([, count]) => count === maxVotes).map(([id]) => id)
        : [];
      for (const [voterId, targetId] of votes.entries()) {
        if (winners.includes(targetId)) {
          const voter = players.get(voterId);
          if (voter) voter.score += 100;
        }
      }
      const ranked = rankedPlayers();
      state.votingResults = {
        totals: ranked.map((player) => {
          const votesForPlayer = totals.get(player.id) || 0;
          return {
            id: player.id,
            name: player.name,
            avatar: player.avatar,
            votes: votesForPlayer,
            percent: votes.size ? Math.round(votesForPlayer / votes.size * 100) : 0
          };
        }),
        winners: winners.map((id) => {
          const winner = players.get(id);
          return winner ? { id, name: winner.name, avatar: winner.avatar } : null;
        }).filter(Boolean),
        responses: votes.size
      };
      state.phase = "voting_results";
      emitSfx("reveal");
      if (state.votingResults.winners.length) {
        emitSfx("fanfare");
        io.emit("game:votingWinner", { winners: state.votingResults.winners });
      }
    }
  }));

  socket.on("host:drawBingo", () => hostOnly(socket, () => {
    if (state.phase !== "bingo" || state.bingoWinner) return;
    const remaining = gameData.bingoItems.filter((item) => !state.calledItems.includes(item));
    if (remaining.length === 0) return;
    const item = remaining[Math.floor(Math.random() * remaining.length)];
    state.calledItems.push(item);
    emitSfx("draw");
    io.emit("game:bingoDraw", { item });
  }));

  socket.on("host:reset", () => hostOnly(socket, resetGame));

  socket.on("disconnect", () => {
    const player = players.get(socket.id);
    if (player) {
      player.online = false;
      publishState();
    }
  });
});

httpServer.listen(PORT, () => {
  console.log(`Juego listo en http://localhost:${PORT}`);
});
