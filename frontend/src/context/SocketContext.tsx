import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  ReactNode,
} from 'react';
import { io, Socket } from 'socket.io-client';
import { useAuth } from './AuthContext';
import { SERVER_BASE_URL } from '../services/api';
import { auth, authProvider } from '../services/firebase';

interface SocketContextValue {
  socket: Socket | null;
  isConnected: boolean;
}

const SocketContext = createContext<SocketContextValue>({
  socket: null,
  isConnected: false,
});

const AUTH_ERROR_CODES = [
  'TOKEN_EXPIRED',
  'SESSION_REVOKED',
  'INVALID_TOKEN',
  'AUTH_REQUIRED',
  'PROFILE_NOT_FOUND',
];

export function SocketProvider({ children }: { children: ReactNode }) {
  const { token, user } = useAuth();
  const socketRef = useRef<Socket | null>(null);
  const refreshedAuth = useRef(false);
  const [socket, setSocket] = useState<Socket | null>(null);
  const [isConnected, setIsConnected] = useState(false);

  useEffect(() => {
    // Only connect once we have both a token and a verified user. Unverified
    // Firebase accounts must not open a socket; the backend would reject it.
    const canConnect =
      Boolean(token && user) && (authProvider !== 'firebase' || user!.isVerified);

    if (!canConnect) {
      if (socketRef.current) {
        socketRef.current.disconnect();
        socketRef.current = null;
      }
      setSocket(null);
      setIsConnected(false);
      return;
    }

    refreshedAuth.current = false;

    const socket = io(SERVER_BASE_URL, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    });

    socket.on('connect', () => {
      console.log('[Socket] Connected:', socket.id);
      setIsConnected(true);
    });

    socket.on('disconnect', (reason) => {
      console.log('[Socket] Disconnected:', reason);
      setIsConnected(false);
    });

    socket.on('connect_error', async (error) => {
      console.warn('[Socket] Connection error:', error.message);

      // A rotated Firebase token is the common cause of a rejected
      // handshake. Refresh once, then let Socket.IO's normal reconnect
      // backoff take over if it still fails.
      if (
        authProvider === 'firebase' &&
        !refreshedAuth.current &&
        AUTH_ERROR_CODES.includes(error.message) &&
        auth?.currentUser
      ) {
        refreshedAuth.current = true;
        try {
          const freshToken = await auth.currentUser.getIdToken(true);
          if (freshToken) {
            socket.auth = { token: freshToken };
            socket.connect();
          }
        } catch {
          // Fall through to the normal reconnect loop.
        }
      }
    });

    socketRef.current = socket;
    setSocket(socket);

    return () => {
      socket.disconnect();

      if (socketRef.current === socket) {
        socketRef.current = null;
        setSocket(current => current === socket ? null : current);
        setIsConnected(false);
      }
    };
  }, [token, user]);

  return (
    <SocketContext.Provider value={{ socket, isConnected }}>
      {children}
    </SocketContext.Provider>
  );
}

export function useSocket(): SocketContextValue {
  return useContext(SocketContext);
}
