import type { Socket } from 'socket.io';
import {
  changePasswordSchema,
  leaderboardGetSchema,
  loginSchema,
  nameSetSchema,
  profileGetSchema,
  registerSchema,
  sessionHelloSchema,
  tokenOnlySchema,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@ttt/shared';
import { handler } from './handler.js';
import type { Caller, PlayerService } from './players.js';

type AnySocket = Socket<ClientToServerEvents, ServerToClientEvents>;

/**
 * session:hello, name:set, account:*, profile:get and leaderboard:get. Each call sends its
 * token; the socket id identifies the connection that holds a picked name, and `ip` (see
 * clientIp.ts) keys the rate limits. Passwords are never logged or sent back.
 */
export function attachAccountHandlers(socket: AnySocket, players: PlayerService, ip: string): void {
  const member = socket.id;
  const caller: Caller = { member, ip };
  socket.on(
    'session:hello',
    handler(sessionHelloSchema, ({ token, name }) => players.hello(token, name, caller)),
  );
  socket.on(
    'name:set',
    handler(nameSetSchema, ({ token, name }) => players.setName(token, name, caller)),
  );
  socket.on(
    'account:register',
    handler(registerSchema, ({ token, password }) => players.register(token, password, caller)),
  );
  socket.on(
    'account:login',
    handler(loginSchema, ({ token, name, password }) =>
      players.login(token, name, password, caller),
    ),
  );
  socket.on(
    'account:logout',
    handler(tokenOnlySchema, ({ token }) => players.logout(token)),
  );
  socket.on(
    'account:changePassword',
    handler(changePasswordSchema, ({ token, oldPassword, newPassword }) =>
      players.changePassword(token, oldPassword, newPassword, caller),
    ),
  );
  socket.on(
    'profile:get',
    handler(profileGetSchema, ({ nickname }) => players.profile(nickname)),
  );
  socket.on(
    'leaderboard:get',
    handler(leaderboardGetSchema, ({ timeControl, limit, offset, token }) =>
      players.leaderboard(timeControl, limit, offset, token),
    ),
  );
  socket.on('disconnect', () => players.disconnect(member));
}
