export type PlatformType = 'web' | 'android' | 'windows';

export interface UserStats {
  totalGames: number;
  wins: number;
  losses: number;
  draws: number;
  chessPlayed: number;
  chessWins: number;
  tttPlayed: number;
  tttWins: number;
  todPlayed: number;
}

export interface UserSettings {
  privacy: {
    profileVisibility: 'public' | 'private';
    friendRequestsFrom: 'everyone' | 'none';
    messagesFrom: 'everyone' | 'friends';
    showOnlineStatus: boolean;
    showLastSeen: boolean;
    readReceipts: boolean;
    typingIndicators: boolean;
    blockedUsers: string[];
  };
  security: {
    twoFactorEnabled: boolean;
    emailVerified: boolean;
    suspiciousLoginAlerts: boolean;
    recoveryEmail: string;
  };
  notifications: {
    messages: boolean;
    friendRequests: boolean;
    gameInvitations: boolean;
    incomingAudioCalls: boolean;
    incomingVideoCalls: boolean;
    missedCalls: boolean;
    roomInvitations: boolean;
    soundEnabled: boolean;
    vibrationEnabled: boolean;
    doNotDisturb: boolean;
  };
  appearance: {
    themeMode: 'dark' | 'light' | 'system';
    aiPaletteMood: string;
    aiAutoPaletteEnabled: boolean;
    customAccentOklch: string;
    reducedMotion: boolean;
    chatWallpaper: string;
    fontSize: 'small' | 'medium' | 'large';
    interfaceDensity: 'compact' | 'comfortable';
  };
  chat: {
    messagePreview: boolean;
    mediaAutoDownload: 'always' | 'wifi' | 'never';
    chatBackupEnabled: boolean;
    e2eePreferred: boolean;
  };
  game: {
    defaultChessTimeSec: number;
    gameInvitesFrom: 'everyone' | 'friends';
    showInGameStatus: boolean;
    soundEffects: boolean;
    backgroundMusic: boolean;
    gameAnimations: boolean;
    preferredControls: string;
    matchNotifications: boolean;
  };
  device: {
    autoDownloadUpdates: boolean;
    hardwareAcceleration: boolean;
    glassQualityTier: 'auto' | 'ultra' | 'balanced' | 'fallback-css';
  };
  accessibility: {
    language: string;
    textScale: number;
    keyboardNavigation: boolean;
    screenReaderHints: boolean;
    reducedAnimations: boolean;
  };
}

export interface UserProfile {
  id: string;
  playerId: string;
  username: string;
  email: string;
  role: string;
  coins: number;
  createdAt: number;
  displayName: string;
  avatarUrl: string | null;
  bio: string;
  publicProfile: boolean;
  e2eePublicKey: string | null;
  e2eeKeyFingerprint: string | null;
  onlineStatus: string;
  lastSeenAt: number;
  stats: UserStats;
  settings: UserSettings;
}

export interface RoomMember {
  user_id: string;
  role: 'owner' | 'member';
  connected: number;
  joined_at: number;
  last_seen_at: number;
  player_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
}

export interface RoomSnapshot {
  id: string;
  roomCode: string;
  ownerId: string;
  status: 'waiting' | 'ready' | 'in_game' | 'closed';
  maxPlayers: number;
  canSelectGames: boolean;
  members: RoomMember[];
  pendingInvite: null | {
    id: string;
    gameType: 'chess' | 'tictactoe' | 'truth_or_dare';
    senderId: string;
    receiverId: string;
    status: string;
    expiresAt: number;
  };
  activeGame: null | {
    id: string;
    gameType: 'chess' | 'tictactoe' | 'truth_or_dare';
    status: string;
    seq: number;
    state: Record<string, unknown>;
    startedAt: number;
  };
  createdAt: number;
}
