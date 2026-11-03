import { io, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@ttt/shared';

export type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/** One shared connection for the whole app; Socket.IO handles reconnects. */
export const socket: ClientSocket = io({ transports: ['websocket', 'polling'] });
