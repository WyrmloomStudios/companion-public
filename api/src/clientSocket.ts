import { io, Socket } from 'socket.io-client';

const socket: Socket = io('http://localhost:3000/chat', {
  auth: {
    token: 'your-jwt-token-here',
  },
  reconnection: true,
  reconnectionAttempts: 10,
  reconnectionDelay: 1000,
  reconnectionDelayMax: 5000,
});

socket.on('connect', () => {
  console.log('Connected:', socket.id);
});

socket.on('disconnect', (reason) => {
  console.log('Disconnected:', reason);
});

socket.on('error', (data: { message: string }) => {
  console.error('Server error:', data.message);
});

socket.on('state:sync', (data: { emotionState: EmotionState }) => {
  console.log('Initial emotion state:', data.emotionState);
});

socket.on('emotion:update', (data: { state: EmotionState }) => {
  console.log('Emotion updated:', data.state);
});

let responseBuffer = '';

socket.on('response:start', () => {
  responseBuffer = '';
  console.log('AI is responding...');
});

socket.on('response:chunk', (data: { content: string }) => {
  responseBuffer += data.content;
});

socket.on('response:end', () => {
  console.log('Response complete:', responseBuffer);
});

socket.on(
  'message:receipt',
  (data: { seq: number; state: 'sent' | 'read'; at: string }) => {
    console.log('Receipt:', data.seq, data.state, data.at);
  },
);

socket.on('proactive:message', (data: { content: string; reason: string }) => {
  console.log('AI reached out:', data.content);
});

function sendMessage(content: string) {
  console.log('sending message', content);
  socket.emit('message', { content });
}

function sendTyping(isTyping: boolean) {
  socket.emit('typing', { isTyping });
}

interface EmotionState {
  warmth: number;
  energy: number;
  guard: number;
  warmthBaseline: number;
  energyBaseline: number;
  guardBaseline: number;
  trustScore: number;
  lastUpdated: string;
}

export { socket, sendMessage, sendTyping };
