import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  Ban,
  Camera,
  Check,
  CheckCheck,
  Download,
  Edit3,
  Flag,
  Image as ImageIcon,
  Lock,
  Mic,
  Pause,
  Phone,
  PhoneOff,
  Pin,
  Play,
  Reply,
  Search,
  Send,
  Square,
  SwitchCamera,
  Trash2,
  Video,
  VideoOff,
  MicOff,
  X,
} from 'lucide-react';
import {
  LiquidGlassButton,
  LiquidGlassCard,
  LiquidGlassModal,
  LiquidGlassSearchBar,
} from '../../components/liquid-glass/LiquidGlass';
import { apiRequest, getApiBase, getWsUrl, loadTokens } from '../../services/api';
import { decryptMessageFromPeer, encryptMessageForPeer, ensureLocalIdentityKeypair } from '../../services/cryptoE2ee';
import { createReconnectingWs, type RealtimeTransportStatus } from '../../services/wsReconnect';
import type { UserProfile } from '../../types/frenzo';

interface ConversationItem {
  id: string;
  peer_id: string;
  peer_player_id: string;
  peer_username: string;
  peer_display_name: string;
  peer_avatar_url: string | null;
  peer_online_status: string;
  peer_last_seen_at: number;
  peer_e2ee_public_key: string | null;
  peer_e2ee_fingerprint: string | null;
  pinned: boolean;
  archived: boolean;
  unreadCount: number;
  lastMessage: {
    id: string;
    sender_id: string;
    msg_type: string;
    body: string;
    encrypted: number;
    deleted_at: number | null;
    created_at: number;
  } | null;
}

interface ChatMessage {
  id: string;
  conversation_id: string;
  sender_id: string;
  recipient_id: string;
  msg_type: 'text' | 'image' | 'video' | 'voice' | 'call_log';
  body: string;
  decryptedBody?: string;
  encrypted: number;
  iv: string | null;
  media_id: string | null;
  media_meta_json: string | null;
  reply_to_id: string | null;
  edited_at: number | null;
  deleted_at: number | null;
  delivered_at: number | null;
  read_at: number | null;
  created_at: number;
}

interface MessagingCenterProps {
  user: UserProfile;
}

export function MessagingCenter({ user }: MessagingCenterProps) {
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeConv, setActiveConv] = useState<ConversationItem | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [searchQ, setSearchQ] = useState('');
  const [searchResults, setSearchResults] = useState<Array<Record<string, any>>>([]);
  const [showArchived, setShowArchived] = useState(false);

  const [textInput, setTextInput] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [peerTyping, setPeerTyping] = useState(false);
  const [e2eeEnabled, setE2eeEnabled] = useState(user.settings.chat.e2eePreferred);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [commStatus, setCommStatus] = useState<RealtimeTransportStatus>('connecting');
  const [error, setError] = useState('');

  // Media preview modal (gallery image/video)
  const [pendingFiles, setPendingFiles] = useState<Array<{ file: File; url: string; kind: 'image' | 'video' }>>([]);
  const [mediaCaption, setMediaCaption] = useState('');
  const [lightboxMedia, setLightboxMedia] = useState<{ url: string; kind: 'image' | 'video' } | null>(null);

  // Live camera capture & video recording
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraMode, setCameraMode] = useState<'photo' | 'video'>('photo');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [cameraRecording, setCameraRecording] = useState(false);
  const [capturedBlob, setCapturedBlob] = useState<{ blob: Blob; url: string; kind: 'image' | 'video' } | null>(null);
  const camVideoRef = useRef<HTMLVideoElement | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const camRecorderRef = useRef<MediaRecorder | null>(null);

  // Voice recording
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [voicePreview, setVoicePreview] = useState<{ blob: Blob; url: string; durationSec: number } | null>(null);
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // WebRTC Audio & Video Calling
  const [callState, setCallState] = useState<
    | null
    | {
        callId: string;
        direction: 'outgoing' | 'incoming';
        status: 'ringing' | 'connected';
        mode: 'audio' | 'video';
        peerId: string;
        peerName: string;
        muted: boolean;
        cameraOff: boolean;
        startedAt?: number;
      }
  >(null);
  const [callDurationSec, setCallDurationSec] = useState(0);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localCallStreamRef = useRef<MediaStream | null>(null);
  const localVideoElRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoElRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioElRef = useRef<HTMLAudioElement | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const activeConvRef = useRef<ConversationItem | null>(null);
  activeConvRef.current = activeConv;
  const msgEndRef = useRef<HTMLDivElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  // Publish local E2EE public key once
  useEffect(() => {
    void ensureLocalIdentityKeypair().then(async ({ publicKeyB64, fingerprint }) => {
      if (user.e2eePublicKey !== publicKeyB64) {
        await apiRequest('/api/v1/profile/me', {
          method: 'PATCH',
          body: JSON.stringify({ e2eePublicKey: publicKeyB64, e2eeKeyFingerprint: fingerprint }),
        }).catch(() => {});
      }
    });
  }, [user.e2eePublicKey]);

  async function loadConversations() {
    try {
      const res = await apiRequest<{ conversations: ConversationItem[] }>('/api/comm/conversations');
      setConversations((prev) => (JSON.stringify(prev) === JSON.stringify(res.conversations) ? prev : res.conversations));
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    void loadConversations();
  }, []);

  // Connect to Server 3 /ws/comm
  useEffect(() => {
    const conn = createReconnectingWs({
      path: '/ws/comm',
      onStatusChange: setCommStatus,
      onOpen: (ws) => {
        wsRef.current = ws;
      },
      onMessage: async (ev) => {
        try {
          const msg = JSON.parse(ev.data) as { event: string; payload: any };
          if (msg.event === 'comm:message') {
            const incoming = msg.payload as ChatMessage;
            const current = activeConvRef.current;
            const ws = wsRef.current;
            const isInActive = Boolean(current && incoming.conversation_id === current.id);
            if (isInActive && current) {
              const decrypted = await tryDecrypt(incoming, current.peer_e2ee_public_key);
              setMessages((prev) => {
                if (prev.some((m) => m.id === decrypted.id)) return prev;
                let removed = false;
                const incomingText = decrypted.decryptedBody ?? decrypted.body;
                const filtered = prev.filter((m) => {
                  if (
                    !removed &&
                    m.id.startsWith('optimistic-') &&
                    m.sender_id === user.id &&
                    decrypted.sender_id === user.id &&
                    (m.decryptedBody ?? m.body) === incomingText
                  ) {
                    removed = true;
                    return false;
                  }
                  return true;
                });
                return [...filtered, decrypted];
              });
              if (incoming.sender_id !== user.id && ws?.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ action: 'comm:read', data: { conversationId: current.id } }));
              }
            }

            let foundExisting = false;
            setConversations((prev) => {
              const idx = prev.findIndex((c) => c.id === incoming.conversation_id);
              if (idx === -1) return prev;
              foundExisting = true;
              const target = prev[idx];
              const nextConv: ConversationItem = {
                ...target,
                unreadCount:
                  incoming.sender_id !== user.id && !isInActive ? target.unreadCount + 1 : isInActive ? 0 : target.unreadCount,
                lastMessage: {
                  id: incoming.id,
                  sender_id: incoming.sender_id,
                  msg_type: incoming.msg_type,
                  body: incoming.body,
                  encrypted: incoming.encrypted,
                  deleted_at: incoming.deleted_at,
                  created_at: incoming.created_at,
                },
              };
              const rest = prev.filter((_, i) => i !== idx);
              const pinned = rest.filter((c) => c.pinned);
              const unpinned = rest.filter((c) => !c.pinned);
              return nextConv.pinned ? [nextConv, ...pinned, ...unpinned] : [...pinned, nextConv, ...unpinned];
            });
            if (!foundExisting) {
              void loadConversations();
            }
          } else if (msg.event === 'comm:message_updated') {
            const updated = msg.payload as ChatMessage;
            const current = activeConvRef.current;
            const dec = await tryDecrypt(updated, current?.peer_e2ee_public_key || null);
            setMessages((prev) => prev.map((m) => (m.id === dec.id ? dec : m)));
          } else if (msg.event === 'comm:typing') {
            if (activeConvRef.current?.id === msg.payload.conversationId) {
              setPeerTyping(Boolean(msg.payload.typing));
            }
          } else if (msg.event === 'comm:read_receipt') {
            if (activeConvRef.current?.id === msg.payload.conversationId) {
              setMessages((prev) =>
                prev.map((m) => (m.sender_id === user.id && !m.read_at ? { ...m, read_at: msg.payload.readAt } : m)),
              );
            }
          } else if (msg.event === 'comm:presence') {
            setConversations((prev) =>
              prev.map((c) =>
                c.peer_id === msg.payload.userId
                  ? { ...c, peer_online_status: msg.payload.status, peer_last_seen_at: msg.payload.lastSeenAt }
                  : c,
              ),
            );
            if (activeConvRef.current?.peer_id === msg.payload.userId) {
              setActiveConv((prev) =>
                prev
                  ? { ...prev, peer_online_status: msg.payload.status, peer_last_seen_at: msg.payload.lastSeenAt }
                  : prev,
              );
            }
          } else if (msg.event === 'call:incoming') {
            setCallState({
              callId: msg.payload.callId,
              direction: 'incoming',
              status: 'ringing',
              mode: msg.payload.mode,
              peerId: msg.payload.caller.id,
              peerName: msg.payload.caller.displayName || msg.payload.caller.username,
              muted: false,
              cameraOff: false,
            });
          } else if (msg.event === 'call:accepted') {
            setCallState((prev) => (prev ? { ...prev, status: 'connected', startedAt: Date.now() } : prev));
            await startWebRtcCallerOffer(msg.payload.callId);
          } else if (msg.event === 'call:offer') {
            await handleIncomingOffer(msg.payload);
          } else if (msg.event === 'call:answer') {
            await pcRef.current?.setRemoteDescription(new RTCSessionDescription(msg.payload.sdp));
          } else if (msg.event === 'call:ice') {
            if (msg.payload.candidate) {
              await pcRef.current?.addIceCandidate(new RTCIceCandidate(msg.payload.candidate)).catch(() => {});
            }
          } else if (msg.event === 'call:rejected' || msg.event === 'call:ended' || msg.event === 'call:missed') {
            cleanupCall();
            if (msg.event === 'call:missed') setError('Missed call (no answer).');
          }
        } catch {
          // ignore
        }
      },
    });

    return () => {
      conn.dispose();
      wsRef.current = null;
    };
  }, [user.id]);

  // Adaptive non-overlapping HTTP-sync polling when WebSocket upgrades are unsupported (e.g. Vercel Serverless)
  useEffect(() => {
    if (commStatus !== 'http-sync') return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const syncChats = async () => {
      if (cancelled) return;
      if (document.visibilityState !== 'hidden') {
        await loadConversations();
        const current = activeConvRef.current;
        if (current && !cancelled) {
          try {
            const res = await apiRequest<{ messages: ChatMessage[] }>(`/api/comm/conversations/${current.id}/messages`);
            const decrypted = await Promise.all(res.messages.map((m) => tryDecrypt(m, current.peer_e2ee_public_key)));
            if (!cancelled && activeConvRef.current?.id === current.id) {
              setMessages((prev) => {
                const pending = prev.filter((m) => m.id.startsWith('optimistic-'));
                const existingServer = prev.filter((m) => !m.id.startsWith('optimistic-'));
                const sig = (list: ChatMessage[]) =>
                  list
                    .map((m) => `${m.id}:${m.edited_at ?? ''}:${m.deleted_at ?? ''}:${m.read_at ?? ''}:${m.delivered_at ?? ''}`)
                    .join('|');
                if (sig(existingServer) === sig(decrypted)) return prev;
                const remainingPending = pending.filter(
                  (p) =>
                    !decrypted.some(
                      (d) =>
                        d.sender_id === user.id &&
                        d.created_at >= p.created_at - 5000 &&
                        (d.decryptedBody ?? d.body) === (p.decryptedBody ?? p.body),
                    ),
                );
                return [...decrypted, ...remainingPending];
              });
            }
          } catch {
            // ignore
          }
        }
      }
      if (!cancelled) {
        const delay = document.visibilityState === 'hidden' ? 2500 : 1100;
        timer = setTimeout(() => void syncChats(), delay);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !cancelled) {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void syncChats(), 0);
      }
    };

    timer = setTimeout(() => void syncChats(), 1100);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [commStatus, user.id]);

  async function sendCommAction(action: string, data: Record<string, unknown>, optimisticId?: string) {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ action, data }));
      return;
    }
    if (action === 'comm:typing') return;
    const res = await apiRequest<{ ok: boolean; message?: ChatMessage }>('/api/comm/action', {
      method: 'POST',
      body: JSON.stringify({ action, data }),
    });
    const current = activeConvRef.current;
    if (res.message && current && res.message.conversation_id === current.id) {
      const dec = await tryDecrypt(res.message, current.peer_e2ee_public_key);
      if (action === 'comm:send') {
        setMessages((prev) => {
          const withoutOpt = optimisticId ? prev.filter((m) => m.id !== optimisticId) : prev;
          return withoutOpt.some((m) => m.id === dec.id) ? withoutOpt : [...withoutOpt, dec];
        });
      } else if (action === 'comm:edit' || action === 'comm:delete') {
        setMessages((prev) => prev.map((m) => (m.id === dec.id ? dec : m)));
      }
    }
    if (action === 'comm:send') {
      void loadConversations();
    }
  }

  // Call duration timer
  useEffect(() => {
    if (!callState || callState.status !== 'connected' || !callState.startedAt) {
      setCallDurationSec(0);
      return;
    }
    const t = setInterval(() => {
      setCallDurationSec(Math.floor((Date.now() - callState.startedAt!) / 1000));
    }, 1000);
    return () => clearInterval(t);
  }, [callState?.status, callState?.startedAt]);

  // Auto-scroll chat
  useEffect(() => {
    msgEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeConv?.id]);

  async function tryDecrypt(m: ChatMessage, peerPub: string | null): Promise<ChatMessage> {
    if (!m.encrypted || !m.iv || !peerPub || m.deleted_at) return m;
    try {
      const plain = await decryptMessageFromPeer(m.body, m.iv, peerPub);
      return { ...m, decryptedBody: plain };
    } catch {
      return { ...m, decryptedBody: '[Encrypted with a different device key]' };
    }
  }

  async function openConversation(conv: ConversationItem) {
    setActiveConv(conv);
    setPeerTyping(false);
    setReplyTo(null);
    setEditingMsg(null);
    try {
      const res = await apiRequest<{ messages: ChatMessage[] }>(`/api/comm/conversations/${conv.id}/messages`);
      const decrypted = await Promise.all(res.messages.map((m) => tryDecrypt(m, conv.peer_e2ee_public_key)));
      setMessages(decrypted);
      void sendCommAction('comm:read', { conversationId: conv.id });
      setConversations((prev) => prev.map((c) => (c.id === conv.id ? { ...c, unreadCount: 0 } : c)));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function handleSearchUsers(q: string) {
    setSearchQ(q);
    if (!q.trim()) {
      setSearchResults([]);
      return;
    }
    try {
      const res = await apiRequest<{ users: Array<Record<string, any>> }>(`/api/v1/users/search?q=${encodeURIComponent(q)}`);
      setSearchResults(res.users);
    } catch {
      // ignore
    }
  }

  async function startChatWithUser(peerId: string) {
    try {
      const res = await apiRequest<{ conversation: ConversationItem }>(`/api/comm/conversations/with/${peerId}`, {
        method: 'POST',
      });
      setSearchQ('');
      setSearchResults([]);
      await loadConversations();
      await openConversation(res.conversation);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function sendTextMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!activeConv || !textInput.trim()) return;
    const raw = textInput.trim();
    const targetConv = activeConv;
    const targetReply = replyTo;

    if (editingMsg) {
      const targetEdit = editingMsg;
      setEditingMsg(null);
      setTextInput('');
      try {
        await sendCommAction('comm:edit', { messageId: targetEdit.id, body: raw });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to edit message');
      }
      return;
    }

    const optimisticId = `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const now = Date.now();
    const optimisticMsg: ChatMessage = {
      id: optimisticId,
      conversation_id: targetConv.id,
      sender_id: user.id,
      recipient_id: targetConv.peer_id,
      msg_type: 'text',
      body: raw,
      decryptedBody: raw,
      encrypted: e2eeEnabled && targetConv.peer_e2ee_public_key ? 1 : 0,
      iv: null,
      media_id: null,
      media_meta_json: null,
      reply_to_id: targetReply?.id || null,
      edited_at: null,
      deleted_at: null,
      delivered_at: null,
      read_at: null,
      created_at: now,
    };

    // Instant UI feedback: clear input and append optimistic bubble immediately
    setError('');
    setTextInput('');
    setReplyTo(null);
    setMessages((prev) => [...prev, optimisticMsg]);

    try {
      let body = raw;
      let encrypted = false;
      let iv: string | null = null;
      if (e2eeEnabled && targetConv.peer_e2ee_public_key) {
        const enc = await encryptMessageForPeer(raw, targetConv.peer_e2ee_public_key);
        body = enc.ciphertext;
        iv = enc.iv;
        encrypted = true;
      }

      await sendCommAction(
        'comm:send',
        {
          conversationId: targetConv.id,
          msgType: 'text',
          body,
          encrypted,
          iv,
          replyToId: targetReply?.id || null,
        },
        optimisticId,
      );
      void sendCommAction('comm:typing', { conversationId: targetConv.id, typing: false });
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      setTextInput(raw);
      setReplyTo(targetReply);
      setError(err instanceof Error ? err.message : 'Failed to send message');
    }
  }

  async function uploadMediaBlob(blob: Blob, fileName: string, mimeType: string) {
    if (!activeConv) return null;
    setUploadProgress(15);
    const form = new FormData();
    form.append('file', blob, fileName);
    form.append('conversationId', activeConv.id);
    setUploadProgress(55);
    const uploaded = await apiRequest<{ mediaId: string; signedUrl: string; mimeType: string; sizeBytes: number }>(
      '/api/v1/media/upload',
      { method: 'POST', body: form },
    );
    setUploadProgress(100);
    setTimeout(() => setUploadProgress(null), 500);
    return uploaded;
  }

  async function sendPendingGalleryMedia() {
    if (!activeConv || pendingFiles.length === 0) return;
    try {
      for (const item of pendingFiles) {
        const up = await uploadMediaBlob(item.file, item.file.name, item.file.type);
        if (!up) continue;
        await sendCommAction('comm:send', {
          conversationId: activeConv.id,
          msgType: item.kind,
          body: mediaCaption.trim(),
          mediaId: up.mediaId,
          mediaMeta: { signedUrl: up.signedUrl, mimeType: up.mimeType, sizeBytes: up.sizeBytes },
        });
      }
      pendingFiles.forEach((p) => URL.revokeObjectURL(p.url));
      setPendingFiles([]);
      setMediaCaption('');
    } catch (e) {
      setError((e as Error).message);
      setUploadProgress(null);
    }
  }

  // --- LIVE CAMERA ---
  async function startCamera(nextFacing: 'user' | 'environment' = facingMode) {
    try {
      camStreamRef.current?.getTracks().forEach((t) => t.stop());
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextFacing },
        audio: cameraMode === 'video',
      });
      camStreamRef.current = stream;
      setCameraOpen(true);
      setTimeout(() => {
        if (camVideoRef.current) {
          camVideoRef.current.srcObject = stream;
          void camVideoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch {
      setError('Camera permission denied or no camera device detected.');
    }
  }

  function closeCamera() {
    camStreamRef.current?.getTracks().forEach((t) => t.stop());
    camStreamRef.current = null;
    setCameraOpen(false);
    setCameraRecording(false);
    if (capturedBlob) URL.revokeObjectURL(capturedBlob.url);
    setCapturedBlob(null);
  }

  function snapPhoto() {
    const v = camVideoRef.current;
    if (!v) return;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth || 640;
    canvas.height = v.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) return;
      setCapturedBlob({ blob, url: URL.createObjectURL(blob), kind: 'image' });
    }, 'image/jpeg', 0.9);
  }

  function toggleCameraVideoRecord() {
    if (!camStreamRef.current) return;
    if (cameraRecording) {
      camRecorderRef.current?.stop();
      setCameraRecording(false);
      return;
    }
    const chunks: Blob[] = [];
    const rec = new MediaRecorder(camStreamRef.current);
    rec.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };
    rec.onstop = () => {
      const blob = new Blob(chunks, { type: 'video/webm' });
      setCapturedBlob({ blob, url: URL.createObjectURL(blob), kind: 'video' });
    };
    camRecorderRef.current = rec;
    rec.start();
    setCameraRecording(true);
  }

  async function sendCapturedMedia() {
    if (!activeConv || !capturedBlob) return;
    const ext = capturedBlob.kind === 'image' ? 'jpg' : 'webm';
    const mime = capturedBlob.kind === 'image' ? 'image/jpeg' : 'video/webm';
    try {
      const up = await uploadMediaBlob(capturedBlob.blob, `camera-${Date.now()}.${ext}`, mime);
      if (!up) return;
      await sendCommAction('comm:send', {
        conversationId: activeConv.id,
        msgType: capturedBlob.kind,
        body: mediaCaption.trim(),
        mediaId: up.mediaId,
        mediaMeta: { signedUrl: up.signedUrl, mimeType: up.mimeType, sizeBytes: up.sizeBytes },
      });
      setMediaCaption('');
      closeCamera();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // --- VOICE MESSAGE RECORDING ---
  async function startVoiceRecord() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      voiceChunksRef.current = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) voiceChunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(voiceChunksRef.current, { type: 'audio/webm' });
        setVoicePreview({ blob, url: URL.createObjectURL(blob), durationSec: Math.max(1, voiceSeconds) });
      };
      voiceRecorderRef.current = rec;
      rec.start();
      setVoiceRecording(true);
      setVoiceSeconds(0);
      voiceTimerRef.current = setInterval(() => setVoiceSeconds((s) => s + 1), 1000);
    } catch {
      setError('Microphone permission denied or unavailable.');
    }
  }

  function stopVoiceRecord() {
    if (voiceTimerRef.current) clearInterval(voiceTimerRef.current);
    voiceRecorderRef.current?.stop();
    setVoiceRecording(false);
  }

  async function sendVoicePreview() {
    if (!activeConv || !voicePreview) return;
    try {
      const up = await uploadMediaBlob(voicePreview.blob, `voice-${Date.now()}.webm`, 'audio/webm');
      if (!up) return;
      await sendCommAction('comm:send', {
        conversationId: activeConv.id,
        msgType: 'voice',
        body: `Voice note (${voicePreview.durationSec}s)`,
        mediaId: up.mediaId,
        mediaMeta: { signedUrl: up.signedUrl, durationSec: voicePreview.durationSec },
      });
      URL.revokeObjectURL(voicePreview.url);
      setVoicePreview(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  // --- WEBRTC AUDIO & VIDEO CALLING ---
  async function createPeerConnection(callId: string, mode: 'audio' | 'video') {
    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }],
    });
    pcRef.current = pc;

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: mode === 'video' });
    localCallStreamRef.current = stream;
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    if (localVideoElRef.current) {
      localVideoElRef.current.srcObject = stream;
    }

    pc.ontrack = (ev) => {
      const remoteStream = ev.streams[0];
      if (remoteVideoElRef.current && mode === 'video') {
        remoteVideoElRef.current.srcObject = remoteStream;
      }
      if (remoteAudioElRef.current) {
        remoteAudioElRef.current.srcObject = remoteStream;
      }
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        wsRef.current?.send(JSON.stringify({ action: 'call:ice', data: { callId, candidate: ev.candidate } }));
      }
    };
    return pc;
  }

  function initiateCall(mode: 'audio' | 'video') {
    if (!activeConv) return;
    wsRef.current?.send(
      JSON.stringify({
        action: 'call:initiate',
        data: { calleeId: activeConv.peer_id, conversationId: activeConv.id, mode },
      }),
    );
    setCallState({
      callId: 'pending',
      direction: 'outgoing',
      status: 'ringing',
      mode,
      peerId: activeConv.peer_id,
      peerName: activeConv.peer_display_name,
      muted: false,
      cameraOff: false,
    });
  }

  // Capture real callId when server sends call:ringing
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws) return;
    const handler = (ev: MessageEvent) => {
      try {
        const m = JSON.parse(ev.data);
        if (m.event === 'call:ringing') {
          setCallState((prev) => (prev ? { ...prev, callId: m.payload.callId } : prev));
        }
      } catch {
        // ignore
      }
    };
    ws.addEventListener('message', handler);
    return () => ws.removeEventListener('message', handler);
  }, [callState?.direction]);

  async function acceptIncomingCall() {
    if (!callState) return;
    try {
      await createPeerConnection(callState.callId, callState.mode);
      wsRef.current?.send(JSON.stringify({ action: 'call:accept', data: { callId: callState.callId } }));
      setCallState((prev) => (prev ? { ...prev, status: 'connected', startedAt: Date.now() } : prev));
    } catch {
      setError('Could not access microphone/camera for call.');
      rejectOrHangupCall();
    }
  }

  async function startWebRtcCallerOffer(callId: string) {
    if (!callState) return;
    try {
      const pc = await createPeerConnection(callId, callState.mode);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      wsRef.current?.send(JSON.stringify({ action: 'call:offer', data: { callId, sdp: offer } }));
    } catch {
      setError('Failed to start WebRTC media stream.');
      rejectOrHangupCall();
    }
  }

  async function handleIncomingOffer(payload: { callId: string; sdp: RTCSessionDescriptionInit }) {
    const pc = pcRef.current;
    if (!pc) return;
    await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    wsRef.current?.send(JSON.stringify({ action: 'call:answer', data: { callId: payload.callId, sdp: answer } }));
  }

  function rejectOrHangupCall() {
    if (callState) {
      const action = callState.status === 'ringing' && callState.direction === 'incoming' ? 'call:reject' : 'call:hangup';
      wsRef.current?.send(
        JSON.stringify({ action, data: { callId: callState.callId, durationSec: callDurationSec } }),
      );
    }
    cleanupCall();
  }

  function cleanupCall() {
    localCallStreamRef.current?.getTracks().forEach((t) => t.stop());
    localCallStreamRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
    setCallState(null);
  }

  function toggleMute() {
    const next = !callState?.muted;
    localCallStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = !next));
    setCallState((prev) => (prev ? { ...prev, muted: next } : prev));
  }

  function toggleCallCamera() {
    const next = !callState?.cameraOff;
    localCallStreamRef.current?.getVideoTracks().forEach((t) => (t.enabled = !next));
    setCallState((prev) => (prev ? { ...prev, cameraOff: next } : prev));
  }

  const visibleConvs = conversations.filter((c) => (showArchived ? c.archived : !c.archived));

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {error && (
        <div style={{ padding: 10, borderRadius: 12, border: '1px solid var(--fz-danger)', color: 'var(--fz-danger)', display: 'flex', justifyContent: 'space-between' }}>
          <span>{error}</span>
          <button type="button" onClick={() => setError('')} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}>✕</button>
        </div>
      )}

      <div className={`fz-chat-layout ${activeConv ? 'has-active-chat' : ''}`}>
        {/* LEFT PANEL */}
        <LiquidGlassCard className="fz-card-pad fz-chat-list-panel" style={{ display: 'flex', flexDirection: 'column', gap: 12, overflow: 'hidden' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 className="fz-display" style={{ margin: 0, fontSize: '1.5rem' }}>Messages</h2>
            <LiquidGlassButton size="sm" variant="ghost" onClick={() => setShowArchived(!showArchived)}>
              <Archive size={14} /> {showArchived ? 'Active' : 'Archived'}
            </LiquidGlassButton>
          </div>

          <LiquidGlassSearchBar
            icon={<Search size={16} />}
            value={searchQ}
            onChange={(e) => void handleSearchUsers(e.target.value)}
            placeholder="Search Player ID, @username, name..."
          />

          {searchResults.length > 0 && (
            <div style={{ display: 'grid', gap: 6, maxHeight: 200, overflowY: 'auto', padding: 6, borderRadius: 12, border: '1px solid var(--fz-primary)' }}>
              <div style={{ fontSize: '0.76rem', color: 'var(--fz-primary)', fontWeight: 700 }}>Start New Chat</div>
              {searchResults.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => void startChatWithUser(u.id)}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: 8,
                    borderRadius: 10,
                    border: '1px solid var(--fz-border)',
                    background: 'var(--fz-surface)',
                    color: 'var(--fz-text)',
                    cursor: 'pointer',
                    textAlign: 'left',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700 }}>{u.display_name}</div>
                    <div className="fz-mono" style={{ fontSize: '0.75rem', color: 'var(--fz-text-muted)' }}>
                      @{u.username} • {u.player_id}
                    </div>
                  </div>
                  <span className="fz-pill" style={{ color: u.online_status === 'online' ? 'var(--fz-success)' : 'var(--fz-text-muted)' }}>
                    {u.online_status}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div style={{ flex: 1, overflowY: 'auto', display: 'grid', gap: 8, alignContent: 'start' }}>
            {visibleConvs.length === 0 && (
              <p style={{ color: 'var(--fz-text-muted)', fontSize: '0.9rem' }}>
                Search for a player by username or Player ID above to start an encrypted conversation.
              </p>
            )}
            {visibleConvs.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => void openConversation(c)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: 10,
                  borderRadius: 14,
                  border: activeConv?.id === c.id ? '1px solid var(--fz-primary)' : '1px solid var(--fz-border)',
                  background: activeConv?.id === c.id ? 'rgba(242,190,73,0.12)' : 'var(--fz-surface)',
                  color: 'var(--fz-text)',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span
                      style={{
                        width: 9,
                        height: 9,
                        borderRadius: '50%',
                        background: c.peer_online_status === 'online' ? 'var(--fz-success)' : 'var(--fz-text-muted)',
                      }}
                    />
                    <strong style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {c.peer_display_name}
                    </strong>
                    {c.pinned && <Pin size={12} color="var(--fz-primary)" />}
                  </div>
                  <div style={{ fontSize: '0.8rem', color: 'var(--fz-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {c.lastMessage
                      ? c.lastMessage.deleted_at
                        ? 'Message deleted'
                        : c.lastMessage.encrypted
                        ? 'End-to-end encrypted message'
                        : c.lastMessage.body || c.lastMessage.msg_type
                      : `@${c.peer_username}`}
                  </div>
                </div>
                {c.unreadCount > 0 && (
                  <span
                    className="fz-mono"
                    style={{
                      minWidth: 22,
                      height: 22,
                      borderRadius: 999,
                      background: 'var(--fz-primary)',
                      color: 'var(--fz-primary-ink)',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      display: 'grid',
                      placeItems: 'center',
                    }}
                  >
                    {c.unreadCount}
                  </span>
                )}
              </button>
            ))}
          </div>
        </LiquidGlassCard>

        {/* RIGHT PANEL: CHAT WINDOW */}
        <LiquidGlassCard className="fz-card-pad fz-chat-thread-panel" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 420 }}>
          {!activeConv ? (
            <div style={{ margin: 'auto', textAlign: 'center', color: 'var(--fz-text-muted)', maxWidth: 360 }}>
              <img src="/assets/frenzo/symbol-messages.png" alt="FRENZO Chat" style={{ width: 78, marginBottom: 12 }} />
              <h3 className="fz-display" style={{ margin: '0 0 6px', color: 'var(--fz-text)' }}>
                FRENZO Encrypted Direct Messaging
              </h3>
              <p style={{ margin: 0, fontSize: '0.9rem' }}>
                Select a conversation or search any player by username or Player ID to chat, share photos & videos, record voice notes, or launch HD WebRTC audio/video calls.
              </p>
            </div>
          ) : (
            <>
              {/* Chat Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingBottom: 12, borderBottom: '1px solid var(--fz-border)', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <button
                    type="button"
                    className="fz-icon-btn fz-chat-mobile-back"
                    aria-label="Back to chats"
                    onClick={() => setActiveConv(null)}
                  >
                    <ArrowLeft size={16} />
                  </button>
                  <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <strong>{activeConv.peer_display_name}</strong>
                    <span className="fz-mono" style={{ fontSize: '0.78rem', color: 'var(--fz-text-muted)' }}>
                      {activeConv.peer_player_id}
                    </span>
                    {activeConv.peer_e2ee_public_key && (
                      <button
                        type="button"
                        className="fz-pill"
                        onClick={() => setE2eeEnabled(!e2eeEnabled)}
                        style={{
                          cursor: 'pointer',
                          color: e2eeEnabled ? 'var(--fz-success)' : 'var(--fz-text-muted)',
                        }}
                        title={`Safety Fingerprint: ${activeConv.peer_e2ee_fingerprint}`}
                      >
                        <Lock size={12} /> {e2eeEnabled ? 'E2EE On' : 'E2EE Off'}
                      </button>
                    )}
                  </div>
                  <div style={{ fontSize: '0.78rem', color: peerTyping ? 'var(--fz-primary)' : 'var(--fz-text-muted)' }}>
                    {peerTyping
                      ? 'Typing...'
                      : activeConv.peer_online_status === 'online'
                      ? 'Online now'
                      : `Last seen ${new Date(activeConv.peer_last_seen_at).toLocaleString()}`}
                  </div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button type="button" className="fz-icon-btn" aria-label="Audio Call" onClick={() => initiateCall('audio')}>
                    <Phone size={16} />
                  </button>
                  <button type="button" className="fz-icon-btn" aria-label="Video Call" onClick={() => initiateCall('video')}>
                    <Video size={16} />
                  </button>
                  <button
                    type="button"
                    className="fz-icon-btn"
                    aria-label="Pin Chat"
                    onClick={() =>
                      void apiRequest(`/api/comm/conversations/${activeConv.id}/flags`, {
                        method: 'PATCH',
                        body: JSON.stringify({ pinned: !activeConv.pinned }),
                      }).then(loadConversations)
                    }
                  >
                    <Pin size={16} />
                  </button>
                  <button
                    type="button"
                    className="fz-icon-btn"
                    aria-label="Archive Chat"
                    onClick={() =>
                      void apiRequest(`/api/comm/conversations/${activeConv.id}/flags`, {
                        method: 'PATCH',
                        body: JSON.stringify({ archived: !activeConv.archived }),
                      }).then(() => {
                        setActiveConv(null);
                        void loadConversations();
                      })
                    }
                  >
                    <Archive size={16} />
                  </button>
                  <button
                    type="button"
                    className="fz-icon-btn"
                    aria-label="Block User"
                    onClick={() =>
                      void apiRequest(`/api/v1/users/${activeConv.peer_id}/block`, {
                        method: 'POST',
                        body: JSON.stringify({ blocked: true }),
                      }).then(() => {
                        setActiveConv(null);
                        setError('User blocked.');
                      })
                    }
                  >
                    <Ban size={16} />
                  </button>
                  <button
                    type="button"
                    className="fz-icon-btn"
                    aria-label="Report User"
                    onClick={() =>
                      void apiRequest(`/api/v1/users/${activeConv.peer_id}/report`, {
                        method: 'POST',
                        body: JSON.stringify({ reason: 'User report from chat' }),
                      }).then(() => setError('Safety report submitted.'))
                    }
                  >
                    <Flag size={16} />
                  </button>
                </div>
              </div>

              {/* Message Feed */}
              <div style={{ flex: 1, overflowY: 'auto', padding: '14px 4px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                {messages.map((m) => {
                  const mine = m.sender_id === user.id;
                  const meta = m.media_meta_json ? (JSON.parse(m.media_meta_json) as { signedUrl?: string }) : null;
                  const mediaUrl = meta?.signedUrl ? `${getApiBase()}${meta.signedUrl}` : null;
                  const displayBody = m.deleted_at ? 'This message was deleted' : m.decryptedBody ?? m.body;
                  return (
                    <div key={m.id} className={`fz-msg-bubble ${mine ? 'mine' : 'theirs'}`}>
                      {m.reply_to_id && (
                        <div style={{ fontSize: '0.75rem', opacity: 0.75, marginBottom: 4, borderLeft: '2px solid var(--fz-primary)', paddingLeft: 6 }}>
                          Replying to message
                        </div>
                      )}

                      {!m.deleted_at && m.msg_type === 'image' && mediaUrl && (
                        <img
                          src={mediaUrl}
                          alt="Shared attachment"
                          style={{ maxWidth: '100%', maxHeight: 260, borderRadius: 12, cursor: 'pointer', display: 'block', marginBottom: 6 }}
                          onClick={() => setLightboxMedia({ url: mediaUrl, kind: 'image' })}
                        />
                      )}

                      {!m.deleted_at && m.msg_type === 'video' && mediaUrl && (
                        <video
                          src={mediaUrl}
                          controls
                          style={{ maxWidth: '100%', maxHeight: 260, borderRadius: 12, display: 'block', marginBottom: 6 }}
                        />
                      )}

                      {!m.deleted_at && m.msg_type === 'voice' && mediaUrl && (
                        <VoiceBubblePlayer src={mediaUrl} />
                      )}

                      {displayBody && (
                        <div style={{ fontStyle: m.deleted_at ? 'italic' : 'normal', opacity: m.deleted_at ? 0.7 : 1 }}>
                          {displayBody}
                        </div>
                      )}

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 4, fontSize: '0.72rem', color: 'var(--fz-text-muted)' }}>
                        <span>
                          {m.encrypted === 1 && '🔒 '}
                          {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          {m.edited_at ? ' (edited)' : ''}
                        </span>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          {!m.deleted_at && (
                            <button type="button" onClick={() => setReplyTo(m)} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0 }} aria-label="Reply">
                              <Reply size={12} />
                            </button>
                          )}
                          {mine && !m.deleted_at && m.msg_type === 'text' && (
                            <button
                              type="button"
                              onClick={() => { setEditingMsg(m); setTextInput(displayBody); }}
                              style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0 }}
                              aria-label="Edit"
                            >
                              <Edit3 size={12} />
                            </button>
                          )}
                          {mine && !m.deleted_at && (
                            <button
                              type="button"
                              onClick={() => void sendCommAction('comm:delete', { messageId: m.id })}
                              style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0 }}
                              aria-label="Delete"
                            >
                              <Trash2 size={12} />
                            </button>
                          )}
                          {mine && (
                            <span title={m.read_at ? 'Read' : m.delivered_at ? 'Delivered' : 'Sent'}>
                              {m.read_at ? (
                                <CheckCheck size={14} color="var(--fz-secondary)" />
                              ) : m.delivered_at ? (
                                <CheckCheck size={14} />
                              ) : (
                                <Check size={14} />
                              )}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
                <div ref={msgEndRef} />
              </div>

              {uploadProgress !== null && (
                <div style={{ fontSize: '0.8rem', color: 'var(--fz-primary)', marginBottom: 6 }}>
                  Uploading encrypted media... {uploadProgress}%
                </div>
              )}

              {(replyTo || editingMsg) && (
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 10px', borderRadius: 10, background: 'var(--fz-surface)', marginBottom: 6, fontSize: '0.82rem' }}>
                  <span>{editingMsg ? 'Editing message' : `Replying to: ${replyTo?.decryptedBody || replyTo?.body}`}</span>
                  <button type="button" onClick={() => { setReplyTo(null); setEditingMsg(null); }} style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}>✕</button>
                </div>
              )}

              {/* Voice recording preview or Composer */}
              {voicePreview ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 10, borderRadius: 14, border: '1px solid var(--fz-primary)' }}>
                  <VoiceBubblePlayer src={voicePreview.url} />
                  <LiquidGlassButton size="sm" variant="primary" onClick={() => void sendVoicePreview()}>
                    <Send size={14} /> Send Voice
                  </LiquidGlassButton>
                  <LiquidGlassButton
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      URL.revokeObjectURL(voicePreview.url);
                      setVoicePreview(null);
                    }}
                  >
                    <X size={14} />
                  </LiquidGlassButton>
                </div>
              ) : (
                <form onSubmit={sendTextMessage} style={{ display: 'flex', gap: 8, alignItems: 'center', paddingTop: 8, borderTop: '1px solid var(--fz-border)' }}>
                  <input
                    ref={galleryInputRef}
                    type="file"
                    accept="image/*,video/*"
                    multiple
                    hidden
                    onChange={(e) => {
                      const files = Array.from(e.target.files || []);
                      setPendingFiles(
                        files.map((file) => ({
                          file,
                          url: URL.createObjectURL(file),
                          kind: file.type.startsWith('video/') ? 'video' : 'image',
                        })),
                      );
                      e.target.value = '';
                    }}
                  />
                  <button type="button" className="fz-icon-btn" aria-label="Gallery Image or Video" onClick={() => galleryInputRef.current?.click()}>
                    <ImageIcon size={17} />
                  </button>
                  <button type="button" className="fz-icon-btn" aria-label="Direct Camera" onClick={() => void startCamera('user')}>
                    <Camera size={17} />
                  </button>
                  <button
                    type="button"
                    className="fz-icon-btn"
                    aria-label={voiceRecording ? 'Stop Voice Recording' : 'Record Voice Message'}
                    style={{ borderColor: voiceRecording ? 'var(--fz-danger)' : undefined, color: voiceRecording ? 'var(--fz-danger)' : undefined }}
                    onClick={() => (voiceRecording ? stopVoiceRecord() : void startVoiceRecord())}
                  >
                    {voiceRecording ? <Square size={16} /> : <Mic size={17} />}
                  </button>
                  {voiceRecording ? (
                    <div className="fz-mono" style={{ flex: 1, color: 'var(--fz-danger)', fontWeight: 700 }}>
                      ● Recording Voice... {voiceSeconds}s
                    </div>
                  ) : (
                    <input
                      className="fz-input"
                      value={textInput}
                      onChange={(e) => {
                        setTextInput(e.target.value);
                        wsRef.current?.send(
                          JSON.stringify({ action: 'comm:typing', data: { conversationId: activeConv.id, typing: e.target.value.length > 0 } }),
                        );
                      }}
                      placeholder="Type a message..."
                    />
                  )}
                  <LiquidGlassButton type="submit" variant="primary" aria-label="Send message" disabled={!textInput.trim()}>
                    <Send size={16} />
                  </LiquidGlassButton>
                </form>
              )}
            </>
          )}
        </LiquidGlassCard>
      </div>

      {/* Gallery Preview Modal */}
      <LiquidGlassModal
        open={pendingFiles.length > 0}
        onClose={() => { pendingFiles.forEach((p) => URL.revokeObjectURL(p.url)); setPendingFiles([]); }}
        title={`Send ${pendingFiles.length} Media Item(s)`}
      >
        <div style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'grid', gap: 10, maxHeight: 320, overflowY: 'auto' }}>
            {pendingFiles.map((item, idx) =>
              item.kind === 'image' ? (
                <img key={idx} src={item.url} alt="Preview" style={{ width: '100%', borderRadius: 12 }} />
              ) : (
                <video key={idx} src={item.url} controls style={{ width: '100%', borderRadius: 12 }} />
              ),
            )}
          </div>
          <input className="fz-input" value={mediaCaption} onChange={(e) => setMediaCaption(e.target.value)} placeholder="Add a caption (optional)..." />
          <LiquidGlassButton variant="primary" onClick={() => void sendPendingGalleryMedia()}>
            <Send size={16} /> Send Now
          </LiquidGlassButton>
        </div>
      </LiquidGlassModal>

      {/* Lightbox Viewer */}
      <LiquidGlassModal open={Boolean(lightboxMedia)} onClose={() => setLightboxMedia(null)} title="Media Viewer" maxWidth="760px">
        {lightboxMedia && (
          <div style={{ display: 'grid', gap: 12 }}>
            {lightboxMedia.kind === 'image' ? (
              <img src={lightboxMedia.url} alt="Full View" style={{ width: '100%', borderRadius: 12 }} />
            ) : (
              <video src={lightboxMedia.url} controls autoPlay style={{ width: '100%', borderRadius: 12 }} />
            )}
            <a href={lightboxMedia.url} download className="fz-btn fz-btn--glass fz-btn--sm" style={{ width: 'fit-content' }}>
              <Download size={14} /> Save Media
            </a>
          </div>
        )}
      </LiquidGlassModal>

      {/* Live Camera Modal */}
      <LiquidGlassModal open={cameraOpen} onClose={closeCamera} title="FRENZO Live Camera" maxWidth="640px">
        <div style={{ display: 'grid', gap: 12 }}>
          {!capturedBlob ? (
            <>
              <div style={{ display: 'flex', gap: 8 }}>
                <LiquidGlassButton size="sm" variant={cameraMode === 'photo' ? 'primary' : 'glass'} onClick={() => setCameraMode('photo')}>
                  Photo
                </LiquidGlassButton>
                <LiquidGlassButton size="sm" variant={cameraMode === 'video' ? 'primary' : 'glass'} onClick={() => setCameraMode('video')}>
                  Video
                </LiquidGlassButton>
                <LiquidGlassButton
                  size="sm"
                  variant="glass"
                  onClick={() => {
                    const next = facingMode === 'user' ? 'environment' : 'user';
                    setFacingMode(next);
                    void startCamera(next);
                  }}
                >
                  <SwitchCamera size={14} /> Flip Camera
                </LiquidGlassButton>
              </div>
              <video ref={camVideoRef} autoPlay playsInline muted style={{ width: '100%', borderRadius: 14, background: '#000' }} />
              <div style={{ display: 'flex', justifyContent: 'center', gap: 12 }}>
                {cameraMode === 'photo' ? (
                  <LiquidGlassButton variant="primary" onClick={snapPhoto}>
                    <Camera size={16} /> Capture Photo
                  </LiquidGlassButton>
                ) : (
                  <LiquidGlassButton variant={cameraRecording ? 'danger' : 'primary'} onClick={toggleCameraVideoRecord}>
                    {cameraRecording ? <Square size={16} /> : <Video size={16} />}
                    {cameraRecording ? 'Stop Recording' : 'Start Recording'}
                  </LiquidGlassButton>
                )}
              </div>
            </>
          ) : (
            <>
              {capturedBlob.kind === 'image' ? (
                <img src={capturedBlob.url} alt="Captured" style={{ width: '100%', borderRadius: 14 }} />
              ) : (
                <video src={capturedBlob.url} controls style={{ width: '100%', borderRadius: 14 }} />
              )}
              <input className="fz-input" value={mediaCaption} onChange={(e) => setMediaCaption(e.target.value)} placeholder="Add caption..." />
              <div style={{ display: 'flex', gap: 10 }}>
                <LiquidGlassButton variant="primary" onClick={() => void sendCapturedMedia()}>
                  <Send size={16} /> Send to Chat
                </LiquidGlassButton>
                <LiquidGlassButton
                  variant="glass"
                  onClick={() => {
                    URL.revokeObjectURL(capturedBlob.url);
                    setCapturedBlob(null);
                  }}
                >
                  Retake
                </LiquidGlassButton>
              </div>
            </>
          )}
        </div>
      </LiquidGlassModal>

      {/* Active Audio / Video Call Modal */}
      <LiquidGlassModal open={Boolean(callState)} onClose={rejectOrHangupCall} title={callState?.mode === 'video' ? 'FRENZO Video Call' : 'FRENZO Audio Call'} maxWidth="680px">
        {callState && (
          <div style={{ display: 'grid', gap: 14, textAlign: 'center' }}>
            <audio ref={remoteAudioElRef} autoPlay />
            {callState.mode === 'video' && (
              <div style={{ position: 'relative', borderRadius: 16, overflow: 'hidden', background: '#05070d', minHeight: 280 }}>
                <video ref={remoteVideoElRef} autoPlay playsInline style={{ width: '100%', maxHeight: 360, objectFit: 'cover' }} />
                <video
                  ref={localVideoElRef}
                  autoPlay
                  playsInline
                  muted
                  style={{
                    position: 'absolute',
                    right: 12,
                    bottom: 12,
                    width: 132,
                    borderRadius: 12,
                    border: '2px solid var(--fz-primary)',
                  }}
                />
              </div>
            )}
            <div>
              <h3 className="fz-display" style={{ margin: 0, fontSize: '1.6rem' }}>{callState.peerName}</h3>
              <div className="fz-mono" style={{ color: 'var(--fz-primary)' }}>
                {callState.status === 'ringing'
                  ? callState.direction === 'incoming'
                    ? `Incoming ${callState.mode} call...`
                    : 'Ringing...'
                  : `Connected • ${Math.floor(callDurationSec / 60)}:${String(callDurationSec % 60).padStart(2, '0')}`}
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 12, flexWrap: 'wrap' }}>
              {callState.status === 'ringing' && callState.direction === 'incoming' && (
                <LiquidGlassButton variant="primary" onClick={() => void acceptIncomingCall()}>
                  <Phone size={16} /> Accept
                </LiquidGlassButton>
              )}
              {callState.status === 'connected' && (
                <>
                  <LiquidGlassButton variant="glass" onClick={toggleMute}>
                    {callState.muted ? <MicOff size={16} /> : <Mic size={16} />}
                    {callState.muted ? 'Unmute' : 'Mute'}
                  </LiquidGlassButton>
                  {callState.mode === 'video' && (
                    <LiquidGlassButton variant="glass" onClick={toggleCallCamera}>
                      {callState.cameraOff ? <VideoOff size={16} /> : <Video size={16} />}
                      {callState.cameraOff ? 'Camera On' : 'Camera Off'}
                    </LiquidGlassButton>
                  )}
                </>
              )}
              <LiquidGlassButton variant="danger" onClick={rejectOrHangupCall}>
                <PhoneOff size={16} /> {callState.status === 'ringing' && callState.direction === 'incoming' ? 'Reject' : 'End Call'}
              </LiquidGlassButton>
            </div>
          </div>
        )}
      </LiquidGlassModal>
    </div>
  );
}

function VoiceBubblePlayer({ src }: { src: string }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 1.5 | 2>(1);

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 210 }}>
      <audio ref={audioRef} src={src} onEnded={() => setPlaying(false)} />
      <button
        type="button"
        className="fz-icon-btn"
        style={{ width: 32, height: 32 }}
        onClick={() => {
          const el = audioRef.current;
          if (!el) return;
          if (playing) {
            el.pause();
            setPlaying(false);
          } else {
            el.playbackRate = speed;
            void el.play();
            setPlaying(true);
          }
        }}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
      >
        {playing ? <Pause size={14} /> : <Play size={14} />}
      </button>
      <div style={{ flex: 1, height: 6, borderRadius: 999, background: 'rgba(255,255,255,0.18)' }} />
      <button
        type="button"
        className="fz-pill fz-mono"
        style={{ cursor: 'pointer', fontSize: '0.72rem' }}
        onClick={() => {
          const next = speed === 1 ? 1.5 : speed === 1.5 ? 2 : 1;
          setSpeed(next);
          if (audioRef.current) audioRef.current.playbackRate = next;
        }}
      >
        {speed}x
      </button>
    </div>
  );
}
