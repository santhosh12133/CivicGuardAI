import React, { useState } from 'react';
import {
  AppBar,
  Toolbar,
  Typography,
  Box,
  Button,
  Avatar,
  IconButton,
  Tooltip,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Alert,
  ButtonBase,
  Menu,
  MenuItem,
  ListItemIcon,
} from '@mui/material';
import KeyIcon from '@mui/icons-material/KeyOutlined';
import ExpandIcon from '@mui/icons-material/ExpandMore';
import MenuIcon from '@mui/icons-material/Menu';
import DarkModeIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeIcon from '@mui/icons-material/LightModeOutlined';
import { useLocation } from 'react-router-dom';
import { useColorMode } from '../theme/ColorMode';
import { authAPI } from '../api/api';
import NotificationBell from './NotificationBell';
import DemoNotice from './DemoNotice';
import FindReport from './FindReport';
import Logo from './Logo';

const ChangePasswordDialog = ({ open, onClose }) => {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [saving, setSaving] = useState(false);

  const reset = () => {
    setCurrent('');
    setNext('');
    setConfirm('');
    setError('');
    setDone(false);
  };

  const close = () => {
    reset();
    onClose();
  };

  const save = async () => {
    if (next.length < 8) return setError('The new password must be at least 8 characters.');
    if (next !== confirm) return setError('The new passwords do not match.');
    try {
      setSaving(true);
      setError('');
      await authAPI.changePassword(current, next);
      setDone(true);
    } catch (err) {
      setError(err.response?.data?.message || err.response?.data?.errors?.[0]?.msg || 'Could not change the password');
    } finally {
      setSaving(false);
    }
    return undefined;
  };

  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="xs">
      <DialogTitle>Change password</DialogTitle>
      <DialogContent>
        {done ? (
          <Alert severity="success" sx={{ mt: 1 }}>Your password has been changed.</Alert>
        ) : (
          <>
            {error && <Alert severity="error" sx={{ mb: 2, mt: 1 }}>{error}</Alert>}
            <TextField label="Current password" type="password" fullWidth margin="dense"
              value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
            <TextField label="New password" type="password" fullWidth margin="dense"
              value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password"
              helperText="At least 8 characters" />
            <TextField label="Confirm new password" type="password" fullWidth margin="dense"
              value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>{done ? 'Close' : 'Cancel'}</Button>
        {!done && (
          <Button variant="contained" onClick={save} disabled={saving || !current || !next}>
            Save password
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
};

const Topbar = ({ user, onMenuClick }) => {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [menuAt, setMenuAt] = useState(null);
  const { mode, toggle } = useColorMode();
  const { pathname } = useLocation();
  const name = user?.name || user?.email || 'Officer';
  const nextMode = mode === 'dark' ? 'light' : 'dark';

  return (
    <AppBar
      position="static"
      color="inherit"
      elevation={0}
      sx={{ bgcolor: 'background.paper', borderBottom: 1, borderColor: 'divider' }}
    >
      <Toolbar sx={{ gap: 1 }}>
        <IconButton edge="start" onClick={onMenuClick} aria-label="Open menu" sx={{ display: { md: 'none' } }}>
          <MenuIcon />
        </IconButton>
        <Box sx={{ display: { xs: 'flex', md: 'none' }, alignItems: 'center', gap: 1, flexGrow: { xs: 1, sm: 0 }, mr: { sm: 2 } }}>
          <Logo size={26} />
          <Typography component="span" sx={{ fontWeight: 800, letterSpacing: '-0.01em' }}>CivicFix</Typography>
        </Box>
        {/* The list of issues has its own, larger search. */}
        <Box sx={{ display: { xs: 'none', sm: 'block' }, flexGrow: 1 }}>{pathname !== '/issues' && <FindReport />}</Box>
        <DemoNotice label />
        <NotificationBell />
        <Tooltip title={`Switch to ${nextMode} mode`}>
          <IconButton onClick={toggle} aria-label={`Switch to ${nextMode} mode`}>
            {mode === 'dark' ? <LightModeIcon /> : <DarkModeIcon />}
          </IconButton>
        </Tooltip>
        <ButtonBase
          onClick={(e) => setMenuAt(e.currentTarget)}
          aria-label="Your account"
          aria-haspopup="menu"
          sx={{ display: 'flex', alignItems: 'center', gap: 1.25, ml: 0.5, p: 0.75, borderRadius: 2, textAlign: 'left', '&:hover, &.Mui-focusVisible': { bgcolor: 'action.hover' } }}
        >
          <Avatar sx={{ width: 32, height: 32, bgcolor: 'primary.main', fontSize: 14, fontWeight: 700 }}>
            {name.trim()[0]?.toUpperCase() || '?'}
          </Avatar>
          <Box sx={{ display: { xs: 'none', sm: 'block' }, lineHeight: 1.2 }}>
            <Typography variant="body2" sx={{ fontWeight: 600, lineHeight: 1.2 }}>{name}</Typography>
            {user?.role && <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'capitalize', lineHeight: 1.2 }}>{user.role}</Typography>}
          </Box>
          <ExpandIcon fontSize="small" sx={{ color: 'text.secondary', display: { xs: 'none', sm: 'block' } }} />
        </ButtonBase>
        <Menu anchorEl={menuAt} open={Boolean(menuAt)} onClose={() => setMenuAt(null)} anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}>
          <MenuItem onClick={() => { setMenuAt(null); setDialogOpen(true); }}>
            <ListItemIcon><KeyIcon fontSize="small" /></ListItemIcon>
            Change password
          </MenuItem>
        </Menu>
      </Toolbar>
      <ChangePasswordDialog open={dialogOpen} onClose={() => setDialogOpen(false)} />
    </AppBar>
  );
};

export default Topbar;
