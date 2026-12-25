import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Box, Button, Divider, IconButton, ListItemButton, Popover, Stack, Tooltip, Typography } from "@mui/material";
import BellIcon from "@mui/icons-material/NotificationsNoneOutlined";
import { useLocation, useNavigate } from "react-router-dom";
import { notificationsAPI, errorText } from "../api/api";

const CHECK_EVERY_MS = 60_000;

const NotificationBell = () => {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [unread, setUnread] = useState(0);
  const [anchor, setAnchor] = useState(null);
  const [items, setItems] = useState(null);
  const [error, setError] = useState("");

  const check = useCallback(() => {
    // A background tab doesn't need to ask.
    if (document.hidden) return;
    notificationsAPI.unread().then(setUnread).catch(() => {});
  }, []);

  // On every page change, every minute, and when the tab is shown again.
  useEffect(() => {
    check();
  }, [check, pathname]);
  useEffect(() => {
    const timer = setInterval(check, CHECK_EVERY_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [check]);

  const open = async (event) => {
    setAnchor(event.currentTarget);
    setItems(null);
    setError("");
    try {
      const data = await notificationsAPI.list();
      setItems(data.items);
      setUnread(data.unread);
    } catch (err) {
      setError(errorText(err, "Could not load notifications"));
    }
  };
  const close = () => setAnchor(null);

  const openItem = (item) => {
    close();
    if (!item.read) notificationsAPI.markRead([item.id]).then(setUnread).catch(() => {});
    navigate(`/issue/${item.issue.id}`);
  };
  const readAll = async () => {
    try {
      setUnread(await notificationsAPI.markRead());
      setItems((list) => list.map((item) => ({ ...item, read: true })));
    } catch (err) {
      setError(errorText(err, "Could not mark them as read"));
    }
  };

  return (
    <>
      <Tooltip title="Notifications">
        <IconButton onClick={open} aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}>
          <Badge badgeContent={unread} color="error" max={99}><BellIcon /></Badge>
        </IconButton>
      </Tooltip>
      <Popover
        open={Boolean(anchor)}
        anchorEl={anchor}
        onClose={close}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{ paper: { sx: { width: 380, maxWidth: "calc(100vw - 32px)", maxHeight: 480 }, "aria-label": "Notifications", role: "dialog" } }}
      >
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 2, py: 1.25 }}>
          <Typography variant="subtitle2">Notifications</Typography>
          <Button size="small" onClick={readAll} disabled={!unread}>Mark all as read</Button>
        </Stack>
        <Divider />
        {error && <Alert severity="error" sx={{ m: 1.5 }}>{error}</Alert>}
        {!items && !error && <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>Loading…</Typography>}
        {items?.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
            Nothing yet. You will see issues assigned to you here.
          </Typography>
        )}
        {items?.map((item) => (
          <ListItemButton key={item.id} onClick={() => openItem(item)} sx={{ alignItems: "flex-start", gap: 1.25, borderRadius: 0 }}>
            <Box sx={{ width: 8, height: 8, mt: 0.9, flexShrink: 0, borderRadius: "50%", bgcolor: item.read ? "transparent" : "primary.main" }} />
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" sx={{ fontWeight: item.read ? 400 : 600, overflowWrap: "anywhere" }}>{item.title}</Typography>
              {item.body && <Typography variant="body2" color="text.secondary" noWrap>{item.body}</Typography>}
              <Typography variant="caption" color="text.secondary">{new Date(item.created_at).toLocaleString("en-IN")}</Typography>
            </Box>
          </ListItemButton>
        ))}
      </Popover>
    </>
  );
};

export default NotificationBell;
