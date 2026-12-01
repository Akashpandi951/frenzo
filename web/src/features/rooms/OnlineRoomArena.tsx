import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Check, Copy, Crown, DoorOpen, Play, Plus, RefreshCw, Shield, UserPlus, Users, X } from 'lucide-react';
import { LiquidGlassButton, LiquidGlassCard, LiquidGlassModal, LiquidGlassSearchBar } from '../../components/liquid-glass/LiquidGlass';
import { apiRequest } from '../../services/api';
import { createReconnectingWs, type RealtimeTransportStatus } from '../../services/wsReconnect';
import type { RoomSnapshot, UserProfile } from '../../types/frenzo';

const ChessView = lazy(() => import('../games/chess/ChessView').then((m) => ({ default: m.ChessView })));
const TicTacToeView = lazy(() => import('../games/tictactoe/TicTacToeView').then((m) => ({ default: m.TicTacToeView })));
const TruthOrDareView = lazy(() => import('../games/truthordare/TruthOrDareView').then((m) => ({ default: m.TruthOrDareView })));

interface OnlineRoomArenaProps {
  user: UserProfile;
  onBalanceUpdated: () => void;
}

export function OnlineRoomArena({ user, onBalanceUpdated }: OnlineRoomArenaProps) {
  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const [joinCode, setJoinCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [transportMode, setTransportMode] = useState<RealtimeTransportStatus>('connecting');
  const [inviteUserModal, setInviteUserModal] = useState(false);
  const [userSearchQ, setUserSearchQ] = useState('');
  const [foundUsers, setFoundUsers] = useState<Array<{ id: string; player_id: string; username: string; display_name: string; online_status: string }>>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const onBalanceUpdatedRef = useRef(onBalanceUpdated);
  onBalanceUpdatedRef.current = onBalanceUpdated;

  // Recover active room if user refreshed or reconnected
  useEffect(() => {
    void apiRequest<{ room: RoomSnapshot | null }>('/api/game/rooms/active')
      .then((res) => {
        if (res.room) setRoom(res.room);
      })
      .catch(() => {});
  }, []);

  // Connect WebSocket to Server 2 whenever in an active room
  useEffect(() => {
    if (!room?.id) return;
    const activeRoomId = room.id;

    const conn = createReconnectingWs({
      path: '/ws/game',
      onStatusChange: setTransportMode,
      onOpen: (ws) => {
        wsRef.current = ws;
        ws.send(JSON.stringify({ action: 'room:subscribe', data: { roomId: activeRoomId } }));
      },
      onMessage: (ev) => {
        try {
          const msg = JSON.parse(ev.data) as { event: string; payload: any };
          if (msg.event === 'room:snapshot' || msg.event === 'room:updated' || msg.event === 'game:started') {
            setRoom(msg.payload);
          } else if (msg.event === 'game:state') {
            setRoom((prev) =>
              prev && prev.activeGame
                ? { ...prev, activeGame: { ...prev.activeGame, seq: msg.payload.seq, state: msg.payload.state } }
                : prev,
            );
            onBalanceUpdatedRef.current();
          } else if (msg.event === 'game:ended_to_room') {
            setRoom(msg.payload.room);
            setNotice(msg.payload.message || 'Returned to game selection.');
          } else if (msg.event === 'game:invite_declined') {
            setNotice('Game invitation was declined. Choose another game.');
          } else if (msg.event === 'game:invite_timeout') {
            setNotice('Game invitation timed out.');
          } else if (msg.event === 'room:closed') {
            setNotice(msg.payload.reason || 'Room closed.');
            setRoom(null);
          } else if (msg.event === 'room:notice') {
            setNotice(msg.payload.message || '');
          } else if (msg.event === 'error') {
            setError(msg.payload.message || 'Action rejected.');
          }
        } catch {
          // ignore
        }
      },
      onClose: () => {
        wsRef.current = null;
      },
    });

    return () => {
      conn.dispose();
      wsRef.current = null;
    };
  }, [room?.id]);

  // Adaptive HTTP-sync chained polling when WebSocket upgrades aren't supported (e.g. Vercel Serverless)
  useEffect(() => {
    if (!room?.id || transportMode !== 'http-sync') return;
    const activeRoomId = room.id;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const schedule = (delay = 650) => {
      if (disposed) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void syncNow();
      }, delay);
    };

    const syncNow = async () => {
      if (disposed) return;
      if (document.visibilityState === 'hidden') {
        schedule(1500);
        return;
      }
      try {
        const res = await apiRequest<{ room: RoomSnapshot | null }>(`/api/game/rooms/${activeRoomId}`);
        if (disposed) return;
        if (!res.room || res.room.status === 'closed') {
          setNotice('Room closed.');
          setRoom(null);
          return;
        }
        setRoom((prev) => (prev && JSON.stringify(prev) === JSON.stringify(res.room) ? prev : res.room));
      } catch {
        // ignore transient error
      }
      schedule(650);
    };

    const onVis = () => {
      if (document.visibilityState === 'visible') void syncNow();
    };
    schedule(650);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [room?.id, transportMode]);

  function sendGameWs(action: string, data: Record<string, unknown> = {}) {
    if (!room?.id) return;
    setError('');
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ action, data: { roomId: room.id, ...data } }));
      return;
    }
    void apiRequest<{ ok: boolean; room?: RoomSnapshot | null; notice?: string | null; closed?: boolean }>(
      '/api/game/action',
      {
        method: 'POST',
        body: JSON.stringify({ action, data: { roomId: room.id, ...data } }),
      },
    )
      .then((res) => {
        if (res.notice) setNotice(res.notice);
        if (res.closed) {
          setRoom(null);
          return;
        }
        if (res.room !== undefined) {
          setRoom(res.room);
          onBalanceUpdatedRef.current();
        }
      })
      .catch((e) => {
        setError((e as Error).message);
      });
  }

  async function handleCreateRoom() {
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ room: RoomSnapshot }>('/api/game/rooms', { method: 'POST' });
      setRoom(res.room);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function handleJoinRoom(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');
    try {
      const res = await apiRequest<{ room: RoomSnapshot }>('/api/game/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomCode: joinCode.trim() }),
      });
      setRoom(res.room);
      setJoinCode('');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function openInviteModal() {
    setInviteUserModal(true);
    try {
      const res = await apiRequest<{ users: typeof foundUsers }>(`/api/v1/users/search?q=${encodeURIComponent(userSearchQ)}`);
      setFoundUsers(res.users);
    } catch {
      // ignore
    }
  }

  async function inviteUserViaChat(targetId: string) {
    if (!room) return;
    try {
      const convRes = await apiRequest<{ conversation: { id: string } }>(`/api/comm/conversations/with/${targetId}`, {
        method: 'POST',
      });
      await apiRequest('/api/comm/action', {
        method: 'POST',
        body: JSON.stringify({
          action: 'comm:send',
          data: {
            conversationId: convRes.conversation.id,
            msgType: 'text',
            body: `Join my FRENZO private game room! Room ID: ${room.roomCode}`,
          },
        }),
      });
      setNotice(`Room ID ${room.roomCode} sent via private chat!`);
      setInviteUserModal(false);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function handleTransferOwnership(targetUserId: string) {
    if (!room) return;
    try {
      const res = await apiRequest<{ room: RoomSnapshot }>(`/api/game/rooms/${room.id}/transfer-ownership`, {
        method: 'POST',
        body: JSON.stringify({ targetUserId }),
      });
      setRoom(res.room);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // INITIAL ONLINE VIEW: ONLY Create Room & Join Room (games NOT shown upfront)
  if (!room) {
    return (
      <div style={{ display: 'grid', gap: 18 }}>
        <div>
          <h1 className="fz-display" style={{ margin: 0, fontSize: '2rem' }}>
            Online Multiplayer Rooms
          </h1>
          <p style={{ color: 'var(--fz-text-muted)', margin: '4px 0 0' }}>
            Create a private 2-player room or join with a Room ID. Games unlock once both players connect.
          </p>
        </div>

        {notice && (
          <div style={{ padding: 12, borderRadius: 12, border: '1px solid var(--fz-secondary)', background: 'rgba(59,158,255,0.14)' }}>
            {notice}
          </div>
        )}
        {error && (
          <div style={{ padding: 12, borderRadius: 12, border: '1px solid var(--fz-danger)', color: 'var(--fz-danger)' }}>
            {error}
          </div>
        )}

        <div className="fz-grid-2">
          <LiquidGlassCard className="fz-card-pad fz-hover-lift" style={{ display: 'grid', gap: 14 }}>
            <div className="fz-pill" style={{ width: 'fit-content' }}>
              <Crown size={14} /> Host & Room Admin
            </div>
            <h2 className="fz-display" style={{ margin: 0, fontSize: '1.65rem' }}>
              Create Private Room
            </h2>
            <p style={{ color: 'var(--fz-text-muted)', margin: 0 }}>
              Generate a unique 6-digit Room ID, invite a friend across Android, Web, or Windows, and control game launches.
            </p>
            <LiquidGlassButton variant="primary" size="lg" onClick={handleCreateRoom}>
              <Plus size={18} /> Create Room
            </LiquidGlassButton>
          </LiquidGlassCard>

          <LiquidGlassCard className="fz-card-pad fz-hover-lift" style={{ display: 'grid', gap: 14 }}>
            <div className="fz-pill" style={{ width: 'fit-content' }}>
              <Users size={14} /> Connect to Friend
            </div>
            <h2 className="fz-display" style={{ margin: 0, fontSize: '1.65rem' }}>
              Join Room
            </h2>
            <form onSubmit={handleJoinRoom} style={{ display: 'grid', gap: 12 }}>
              <input
                aria-label="Enter 6-digit Room ID"
                className="fz-input fz-mono"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                placeholder="Enter 6-digit Room ID (e.g. 482915)"
                required
              />
              <LiquidGlassButton type="submit" variant="secondary" size="lg">
                Join Room
              </LiquidGlassButton>
            </form>
          </LiquidGlassCard>
        </div>
      </div>
    );
  }

  const isOwner = room.ownerId === user.id;
  const pendingInvite = room.pendingInvite;

  // ACTIVE GAME INSIDE ROOM
  if (room.activeGame) {
    return (
      <div style={{ display: 'grid', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="fz-pill fz-mono">ROOM {room.roomCode}</span>
            <span className="fz-pill" style={{ color: transportMode === 'connecting' ? 'var(--fz-warning)' : 'var(--fz-success)' }}>
              {transportMode === 'ws' ? 'Live Synced' : transportMode === 'http-sync' ? 'Cloud Synced' : 'Connecting...'}
            </span>
          </div>
          <div style={{ fontSize: '0.86rem', color: 'var(--fz-text-muted)' }}>
            Leaving the game returns both players to Room Game Selection without closing the room.
          </div>
        </div>

        <Suspense fallback={<LiquidGlassCard className="fz-card-pad">Loading game engine...</LiquidGlassCard>}>
          {room.activeGame.gameType === 'chess' && (
            <ChessView
              mode="online"
              currentUserId={user.id}
              members={room.members}
              onlineState={room.activeGame.state as any}
              onOnlineAction={(a, d) => sendGameWs(a, d)}
              onExitGame={() => sendGameWs('game:exit')}
              onExitRoom={() => sendGameWs('room:exit')}
            />
          )}
          {room.activeGame.gameType === 'tictactoe' && (
            <TicTacToeView
              mode="online"
              currentUserId={user.id}
              members={room.members}
              onlineState={room.activeGame.state as any}
              onOnlineAction={(a, d) => sendGameWs(a, d)}
              onExitGame={() => sendGameWs('game:exit')}
              onExitRoom={() => sendGameWs('room:exit')}
            />
          )}
          {room.activeGame.gameType === 'truth_or_dare' && (
            <TruthOrDareView
              currentUserId={user.id}
              state={room.activeGame.state as any}
              onAction={(a, d) => sendGameWs(a, d)}
              onExitGame={() => sendGameWs('game:exit')}
              onExitRoom={() => sendGameWs('room:exit')}
            />
          )}
        </Suspense>
      </div>
    );
  }

  // ROOM LOBBY + GAME SELECTION (Games appear ONLY after 2 players join)
  const gameCatalog = [
    {
      id: 'chess' as const,
      name: 'CHESS',
      icon: '/assets/frenzo/symbol-chess.png',
      desc: 'Authoritative real-time chess with clocks, castling, en passant, promotion, and rematch.',
    },
    {
      id: 'tictactoe' as const,
      name: 'TIC TAC TOE',
      icon: '/assets/frenzo/symbol-tictactoe.png',
      desc: 'Fast 3×3 neon tactical duels with live scoreboard and multi-round rematches.',
    },
    {
      id: 'truth_or_dare' as const,
      name: 'TRUTH OR DARE',
      icon: '/assets/frenzo/symbol-truthordare.png',
      desc: 'Opposite-seat bottle spin & dice selection with safe prompts and private in-game chat.',
    },
  ];

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <LiquidGlassCard className="fz-card-pad" style={{ display: 'grid', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ fontSize: '0.8rem', color: 'var(--fz-text-muted)' }}>PRIVATE MULTIPLAYER ROOM</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span className="fz-display fz-mono" style={{ fontSize: '2.1rem', fontWeight: 700, color: 'var(--fz-primary)' }}>
                {room.roomCode}
              </span>
              <LiquidGlassButton
                size="sm"
                variant="glass"
                onClick={() => {
                  void navigator.clipboard?.writeText(room.roomCode);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1800);
                }}
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? 'Copied!' : 'Copy Room ID'}
              </LiquidGlassButton>
              {isOwner && (
                <LiquidGlassButton size="sm" variant="secondary" onClick={openInviteModal}>
                  <UserPlus size={14} /> Invite Player
                </LiquidGlassButton>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="fz-pill">
              Status: {room.members.length}/2 Players • {transportMode === 'ws' ? 'Connected' : transportMode === 'http-sync' ? 'Cloud Sync' : 'Connecting'}
            </span>
            <LiquidGlassButton variant="danger" size="sm" onClick={() => sendGameWs('room:exit')}>
              <DoorOpen size={15} /> Exit Room
            </LiquidGlassButton>
          </div>
        </div>

        {notice && (
          <div style={{ padding: 10, borderRadius: 12, border: '1px solid var(--fz-secondary)', background: 'rgba(59,158,255,0.12)' }}>
            {notice}
          </div>
        )}
        {error && (
          <div style={{ padding: 10, borderRadius: 12, border: '1px solid var(--fz-danger)', color: 'var(--fz-danger)' }}>
            {error}
          </div>
        )}

        <div className="fz-grid-2">
          {room.members.map((m) => (
            <div
              key={m.user_id}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: 14,
                borderRadius: 16,
                border: '1px solid var(--fz-border)',
                background: 'var(--fz-surface)',
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <strong>{m.display_name}</strong>
                  {m.role === 'owner' && (
                    <span className="fz-pill" style={{ borderColor: 'var(--fz-primary)', color: 'var(--fz-primary)' }}>
                      <Crown size={12} /> Room Owner
                    </span>
                  )}
                </div>
                <div className="fz-mono" style={{ fontSize: '0.8rem', color: 'var(--fz-text-muted)' }}>
                  @{m.username} • {m.player_id}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="fz-pill" style={{ color: m.connected ? 'var(--fz-success)' : 'var(--fz-warning)' }}>
                  {m.connected ? 'Online' : 'Reconnecting'}
                </span>
                {isOwner && m.user_id !== user.id && (
                  <LiquidGlassButton size="sm" variant="ghost" onClick={() => handleTransferOwnership(m.user_id)} title="Make Room Owner">
                    <Shield size={14} />
                  </LiquidGlassButton>
                )}
              </div>
            </div>
          ))}
          {room.members.length < 2 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 20,
                borderRadius: 16,
                border: '1px dashed var(--fz-border)',
                color: 'var(--fz-text-muted)',
                gap: 10,
              }}
            >
              <RefreshCw size={16} /> Waiting for Player 2 to join Room {room.roomCode}...
            </div>
          )}
        </div>
      </LiquidGlassCard>

      {/* Pending Game Invitation Banner */}
      {pendingInvite && (
        <LiquidGlassCard preset="elevated-modal" className="fz-card-pad" style={{ borderColor: 'var(--fz-primary)' }}>
          {pendingInvite.receiverId === user.id ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <strong style={{ color: 'var(--fz-primary)' }}>Incoming Game Invitation!</strong>
                <div style={{ color: 'var(--fz-text-muted)' }}>
                  Room Owner invited you to play <strong>{pendingInvite.gameType.replace(/_/g, ' ').toUpperCase()}</strong>.
                </div>
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <LiquidGlassButton
                  variant="primary"
                  onClick={() => sendGameWs('game:invite_respond', { inviteId: pendingInvite.id, accept: true })}
                >
                  <Check size={16} /> Accept
                </LiquidGlassButton>
                <LiquidGlassButton
                  variant="danger"
                  onClick={() => sendGameWs('game:invite_respond', { inviteId: pendingInvite.id, accept: false })}
                >
                  <X size={16} /> Decline
                </LiquidGlassButton>
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span>
                Waiting for opponent to accept <strong>{pendingInvite.gameType.replace(/_/g, ' ').toUpperCase()}</strong> invitation...
              </span>
              <span className="fz-pill">20s timeout</span>
            </div>
          )}
        </LiquidGlassCard>
      )}

      {/* Game Selection ONLY visible after 2 players join */}
      {room.canSelectGames && (
        <div style={{ display: 'grid', gap: 14 }}>
          <h2 className="fz-display" style={{ margin: 0, fontSize: '1.65rem' }}>
            {isOwner ? 'Select a Game to Invite Opponent' : 'Waiting for Room Owner to Select a Game'}
          </h2>
          <div className="fz-grid-3">
            {gameCatalog.map((g) => (
              <LiquidGlassCard key={g.id} className="fz-card-pad fz-hover-lift" style={{ display: 'grid', gap: 12 }}>
                <img src={g.icon} alt={g.name} style={{ width: 64, height: 64, objectFit: 'contain' }} />
                <h3 className="fz-display" style={{ margin: 0, fontSize: '1.45rem' }}>{g.name}</h3>
                <p style={{ margin: 0, color: 'var(--fz-text-muted)', fontSize: '0.9rem' }}>{g.desc}</p>
                <LiquidGlassButton
                  variant="primary"
                  disabled={!isOwner || Boolean(pendingInvite)}
                  onClick={() => sendGameWs('game:invite', { gameType: g.id })}
                >
                  <Play size={16} /> {isOwner ? 'Invite & Play' : 'Owner Starts'}
                </LiquidGlassButton>
              </LiquidGlassCard>
            ))}
          </div>
        </div>
      )}

      <LiquidGlassModal open={inviteUserModal} onClose={() => setInviteUserModal(false)} title="Invite Player to Room">
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <LiquidGlassSearchBar
              value={userSearchQ}
              onChange={(e) => setUserSearchQ(e.target.value)}
              placeholder="Search username or FRZ-ID..."
              style={{ flex: 1 }}
            />
            <LiquidGlassButton variant="secondary" onClick={openInviteModal}>Search</LiquidGlassButton>
          </div>
          <div style={{ display: 'grid', gap: 8, maxHeight: 300, overflowY: 'auto' }}>
            {foundUsers.map((u) => (
              <div
                key={u.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: 10,
                  borderRadius: 12,
                  border: '1px solid var(--fz-border)',
                }}
              >
                <div>
                  <strong>{u.display_name}</strong>
                  <div className="fz-mono" style={{ fontSize: '0.78rem', color: 'var(--fz-text-muted)' }}>
                    @{u.username} • {u.player_id}
                  </div>
                </div>
                <LiquidGlassButton size="sm" variant="primary" onClick={() => inviteUserViaChat(u.id)}>
                  Send Room ID
                </LiquidGlassButton>
              </div>
            ))}
          </div>
        </div>
      </LiquidGlassModal>
    </div>
  );
}
