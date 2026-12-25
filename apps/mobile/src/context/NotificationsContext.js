import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { AppState } from 'react-native';
import api from '../utils/api';

const CHECK_EVERY_MS = 60000;

const NotificationsContext = createContext({
  unread: 0,
  setUnread: () => {},
  check: () => {},
});

/** Keeps the number on the bell up to date while the app is open. */
export const NotificationsProvider = ({ children }) => {
  const [unread, setUnread] = useState(0);

  const check = useCallback(async () => {
    try {
      const { data } = await api.get('/api/notifications/unread');
      setUnread(data.unread || 0);
    } catch {
      // Not worth interrupting anyone for: it is asked again in a minute.
    }
  }, []);

  useEffect(() => {
    check();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') check();
    }, CHECK_EVERY_MS);
    // Back from the background: something may have happened meanwhile.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [check]);

  const value = useMemo(() => ({ unread, setUnread, check }), [unread, check]);
  return (
    <NotificationsContext.Provider value={value}>
      {children}
    </NotificationsContext.Provider>
  );
};

export const useNotifications = () => useContext(NotificationsContext);
