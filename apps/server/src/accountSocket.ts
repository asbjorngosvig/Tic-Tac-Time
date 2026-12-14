import type { Socket } from 'socket.io';
import {
  accountClaimSchema,
  accountGetSchema,
  accountRecoverSchema,
  leaderboardGetSchema,
  profileGetSchema,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@ttt/shared';
import { handler } from './handler.js';
import type { PlayerService } from './players.js';

type AnySocket = Socket<ClientToServerEvents, ServerToClientEvents>;

/** account:*, profile:get and leaderboard:get. Stateless per socket: each call sends its token. */
export function attachAccountHandlers(socket: AnySocket, players: PlayerService): void {
  socket.on(
    'account:get',
    handler(accountGetSchema, ({ token }) => players.getAccount(token)),
  );
  socket.on(
    'account:claim',
    handler(accountClaimSchema, ({ token, nickname }) => players.claim(token, nickname)),
  );
  socket.on(
    'account:rename',
    handler(accountClaimSchema, ({ token, nickname }) => players.rename(token, nickname)),
  );
  socket.on(
    'account:recover',
    handler(accountRecoverSchema, ({ token, code }) => players.recover(token, code)),
  );
  socket.on(
    'account:newRecoveryCode',
    handler(accountGetSchema, ({ token }) => players.newRecoveryCode(token)),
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
}
