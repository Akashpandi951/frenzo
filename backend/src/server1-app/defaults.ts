export const DEFAULT_SETTINGS = {
  privacy: {
    profileVisibility: 'public',
    friendRequestsFrom: 'everyone',
    messagesFrom: 'everyone',
    showOnlineStatus: true,
    showLastSeen: true,
    readReceipts: true,
    typingIndicators: true,
    blockedUsers: [] as string[],
  },
  security: {
    twoFactorEnabled: false,
    emailVerified: false,
    suspiciousLoginAlerts: true,
    recoveryEmail: '',
  },
  notifications: {
    messages: true,
    friendRequests: true,
    gameInvitations: true,
    incomingAudioCalls: true,
    incomingVideoCalls: true,
    missedCalls: true,
    roomInvitations: true,
    soundEnabled: true,
    vibrationEnabled: true,
    doNotDisturb: false,
  },
  appearance: {
    themeMode: 'dark',
    aiPaletteMood: 'luxury-obsidian',
    aiAutoPaletteEnabled: true,
    customAccentOklch: '',
    reducedMotion: false,
    chatWallpaper: 'obsidian-glass',
    fontSize: 'medium',
    interfaceDensity: 'comfortable',
  },
  chat: {
    messagePreview: true,
    mediaAutoDownload: 'wifi',
    chatBackupEnabled: false,
    e2eePreferred: true,
  },
  game: {
    defaultChessTimeSec: 600,
    gameInvitesFrom: 'everyone',
    showInGameStatus: true,
    soundEffects: true,
    backgroundMusic: false,
    gameAnimations: true,
    preferredControls: 'auto',
    matchNotifications: true,
  },
  device: {
    autoDownloadUpdates: true,
    hardwareAcceleration: true,
    glassQualityTier: 'auto',
  },
  accessibility: {
    language: 'en',
    textScale: 1.0,
    keyboardNavigation: true,
    screenReaderHints: true,
    reducedAnimations: false,
  },
};

export function createDefaultSettings() {
  return structuredClone(DEFAULT_SETTINGS);
}
