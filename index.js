import { Server } from "socket.io";

const PORT = 8000;

const io = new Server(PORT, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
  },
});

console.log(`Servidor rodando na porta ${PORT}`);

const gameStates = {};

const VICTORY_COMBINATIONS = [
  { indices: [0, 1, 2], svgLineCoords: { x1: 15, y1: 50, x2: 285, y2: 50 } },
  { indices: [3, 4, 5], svgLineCoords: { x1: 15, y1: 150, x2: 285, y2: 150 } },
  { indices: [6, 7, 8], svgLineCoords: { x1: 15, y1: 250, x2: 285, y2: 250 } },
  { indices: [0, 3, 6], svgLineCoords: { x1: 50, y1: 15, x2: 50, y2: 285 } },
  { indices: [1, 4, 7], svgLineCoords: { x1: 150, y1: 15, x2: 150, y2: 285 } },
  { indices: [2, 5, 8], svgLineCoords: { x1: 250, y1: 15, x2: 250, y2: 285 } },
  { indices: [0, 4, 8], svgLineCoords: { x1: 20, y1: 20, x2: 280, y2: 280 } },
  { indices: [2, 4, 6], svgLineCoords: { x1: 280, y1: 20, x2: 20, y2: 280 } },
];

function calculateWinner(boardState) {
  for (const combination of VICTORY_COMBINATIONS) {
    const [a, b, c] = combination.indices;

    if (
      boardState[a] &&
      boardState[a] === boardState[b] &&
      boardState[a] === boardState[c]
    ) {
      return {
        winnerSymbol: boardState[a],
        victoryCombination: combination,
        isDraw: false,
      };
    }
  }

  const isDraw = !boardState.includes(null);

  return {
    winnerSymbol: null,
    victoryCombination: null,
    isDraw,
  };
}

function generateRoomCode() {
  const code = Math.floor(Math.random() * 10000);
  return code.toString().padStart(4, "0");
}

io.on("connection", (socket) => {
  console.log(`Usuário conectado: ${socket.id}`);

  socket.on("create_room", () => {
    let roomCode = generateRoomCode();

    while (io.sockets.adapter.rooms.has(roomCode)) {
      roomCode = generateRoomCode();
    }

    socket.join(roomCode);
    console.log(`Sala criada: ${roomCode} pelo socket ${socket.id}`);

    socket.emit("room_created", roomCode);
  });

  socket.on("join_room", (roomCode) => {
    const room = io.sockets.adapter.rooms.get(roomCode);

    if (!room || room.size === 0) {
      socket.emit("failed_to_join_room", "Sala não encontrada!");
      return;
    }

    if (room.size >= 2) {
      socket.emit("failed_to_join_room", "A sala já está cheia!");
      return;
    }

    socket.join(roomCode);
    socket.emit("room_joined", roomCode);
    console.log(`Usuário ${socket.id} entrou na sala ${roomCode}`);

    if (room.size === 2) {
      const playerSocketIds = Array.from(room);

      // --- CORREÇÃO 1: Player agora é OBJETO ---
      gameStates[roomCode] = {
        board: Array(9).fill(null),
        currentTurn: "X",
        winner: null,
        isDraw: false,
        players: {
          [playerSocketIds[0]]: { symbol: "X", wantsToPlayAgain: false },
          [playerSocketIds[1]]: { symbol: "O", wantsToPlayAgain: false },
        },
      };

      io.to(roomCode).emit("game_started", {
        players: gameStates[roomCode].players,
      });

      console.log(`Jogo iniciado na sala ${roomCode}`);
    }
  });

  socket.on("make_move", ({ roomCode, index }) => {
    const game = gameStates[roomCode];

    if (!game) return;
    if (game.winner || game.isDraw) return;

    // --- CORREÇÃO 2: Acessa .symbol ---
    const playerSymbol = game.players[socket.id]?.symbol;

    if (game.currentTurn !== playerSymbol) return;
    if (game.board[index] !== null) return;

    game.board[index] = playerSymbol;

    const result = calculateWinner(game.board);

    if (result.winnerSymbol) {
      game.winner = result.winnerSymbol;

      io.to(roomCode).emit("game_over", {
        board: game.board,
        winnerSymbol: result.winnerSymbol,
        victoryCombination: result.victoryCombination,
        isDraw: false,
      });
    } else if (result.isDraw) {
      game.isDraw = true;

      io.to(roomCode).emit("game_over", {
        board: game.board,
        winnerSymbol: null,
        victoryCombination: null,
        isDraw: true,
      });
    } else {
      game.currentTurn = game.currentTurn === "X" ? "O" : "X";

      io.to(roomCode).emit("game_state_updated", {
        board: game.board,
        currentTurn: game.currentTurn,
      });
    }
  });

  // --- NOVA LÓGICA DE PLAY AGAIN ---
  socket.on("play_again", (roomCode) => {
    const game = gameStates[roomCode];

    if (!game) return;

    // Agora isso funciona porque players[id] é um objeto
    if (game.players[socket.id]) {
      game.players[socket.id].wantsToPlayAgain = true;
    }

    const players = Object.values(game.players);
    const allReady = players.every((p) => p.wantsToPlayAgain);

    if (allReady) {
      game.board = Array(9).fill(null);
      game.winner = null;
      game.isDraw = false;

      // Reset flags com chaves para evitar warning
      players.forEach((p) => {
        p.wantsToPlayAgain = false;
      });

      game.currentTurn = "X";

      io.to(roomCode).emit("game_started", {
        players: game.players,
      });
    } else {
      socket.emit("waiting_opponent_play_again");
    }
  });

  socket.on("leave_room", (roomCode) => {
    socket.leave(roomCode);
    console.log(`Usuário ${socket.id} saiu da sala ${roomCode}`);

    const room = io.sockets.adapter.rooms.get(roomCode);
    if (!room || room.size === 0) {
      if (gameStates[roomCode]) {
        delete gameStates[roomCode];
        console.log(`Estado do jogo da sala ${roomCode} limpo da memória.`);
      }
    } else {
      io.to(roomCode).emit("opponent_left");
    }

    socket.emit("room_left");
  });

  socket.on("disconnect", () => {
    console.log(`Usuário desconectado: ${socket.id}`);

    const roomCode = Object.keys(gameStates).find((key) =>
      Object.keys(gameStates[key].players).includes(socket.id),
    );

    if (roomCode) {
      socket.to(roomCode).emit("opponent_left");

      delete gameStates[roomCode];
      console.log(
        `Jogo da sala ${roomCode} encerrado pois o jogador ${socket.id} desconectou.`,
      );
    }
  });
});
