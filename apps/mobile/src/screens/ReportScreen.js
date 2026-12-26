import React, { useEffect, useRef, useState } from 'react';
import {
  Image,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Snackbar } from 'react-native-paper';
import MapView, { Marker } from 'react-native-maps';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import api, { newReportId } from '../utils/api';
import RemotePhoto from '../components/RemotePhoto';
import { supportText } from '../components/IssueCard';
import { useAuth } from '../context/AuthContext';
import { useCategories, CATEGORY_ICONS } from '../utils/categories';
import {
  Banner,
  Button,
  Card,
  Field,
  Icon,
  ScreenHeader,
  StatusBadge,
  StatusBarBackdrop,
} from '../ui/components';
import { colors, radius, space, type } from '../ui/theme';
import { timeAgo } from '../ui/time';
import { referenceOf } from '../utils/report';

// Google Maps on Android needs an API key baked into the build; rendering
// MapView without one crashes the app. Without a key, show a link instead.
const MAP_AVAILABLE =
  Platform.OS !== 'android' ||
  Boolean(process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY);

const openInMaps = ({ latitude, longitude }) =>
  Linking.openURL(
    `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`
  );

const TITLE_MAX = 120;
const DESCRIPTION_MAX = 2000;

/** Numbered heading: the form is filled in this order. */
const Step = ({ number, title, hint, children }) => (
  <View style={styles.step}>
    <View style={styles.stepHead}>
      <View style={styles.stepNumber}>
        <Text style={styles.stepNumberText}>{number}</Text>
      </View>
      <Text style={type.heading}>{title}</Text>
    </View>
    {hint ? <Text style={[type.caption, styles.stepHint]}>{hint}</Text> : null}
    {children}
  </View>
);

/**
 * "Is it one of these?" Reports of the same kind close by, shown before a new
 * one is sent. Choosing one supports it; nothing is lost by saying no.
 */
const NearbySheet = ({ reports, busyId, error, onChoose, onSend, onClose }) => (
  <Modal
    visible={Boolean(reports)}
    animationType="slide"
    transparent
    onRequestClose={onClose}
    statusBarTranslucent
  >
    <View style={styles.sheetBackdrop}>
      <View style={styles.sheet}>
        <Text style={type.title}>Is it one of these?</Text>
        <Text style={[type.body, styles.sheetIntro]}>
          {(reports || []).some((issue) => !issue.is_mine)
            ? 'This was already reported close to you. Supporting that report helps the city more than a second one.'
            : 'You already reported something like this close by.'}
        </Text>
        <ScrollView style={styles.sheetList}>
          {(reports || []).map((issue) => (
            <View key={issue.id} style={styles.near}>
              {issue.photo_url ? (
                <RemotePhoto
                  url={issue.photo_url}
                  thumb
                  compact
                  style={styles.nearPhoto}
                  accessibilityLabel="Photo of that report"
                />
              ) : null}
              <View style={styles.nearText}>
                <Text style={type.bodyStrong} numberOfLines={2}>
                  {issue.title}
                </Text>
                <Text style={type.caption}>
                  {[
                    `${issue.distance_m} m away`,
                    timeAgo(issue.created_at),
                    issue.support_count
                      ? supportText(issue.support_count)
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
                <View style={styles.nearFoot}>
                  <StatusBadge status={issue.status} />
                  <Button
                    compact
                    variant="secondary"
                    title={issue.is_mine ? 'Open my report' : 'Yes, this one'}
                    onPress={() => onChoose(issue)}
                    loading={busyId === issue.id}
                    disabled={Boolean(busyId)}
                    testID="nearby-choose"
                  />
                </View>
              </View>
            </View>
          ))}
        </ScrollView>
        {error ? <Banner tone="error">{error}</Banner> : null}
        <Button
          title="No, send my report"
          icon="send-outline"
          onPress={onSend}
          disabled={Boolean(busyId)}
          testID="nearby-send"
        />
        <Button
          variant="ghost"
          compact
          title="Back to the form"
          onPress={onClose}
          disabled={Boolean(busyId)}
        />
      </View>
    </View>
  </Modal>
);

const ReportScreen = ({ navigation }) => {
  const { token } = useAuth();
  const categories = useCategories();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState(null);
  const [photo, setPhoto] = useState(null);
  const [coords, setCoords] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [successMessage, setSuccessMessage] = useState('');
  const [permissionError, setPermissionError] = useState('');
  const [uploadStatus, setUploadStatus] = useState('');
  const [nearby, setNearby] = useState(null);
  const [supporting, setSupporting] = useState(null);
  // Stays the same when a failed report is sent again; see newReportId().
  const reportId = useRef(newReportId());

  const requestLocation = async () => {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted')
      throw new Error(
        'Allow location access so the city team knows where the problem is.'
      );
    const location = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.High,
    });
    return {
      latitude: location.coords.latitude,
      longitude: location.coords.longitude,
    };
  };

  const checkPermissions = async (kind) => {
    try {
      const result =
        kind === 'gallery'
          ? await ImagePicker.requestMediaLibraryPermissionsAsync()
          : await ImagePicker.requestCameraPermissionsAsync();
      if (result.status !== 'granted') {
        setPermissionError(
          kind === 'gallery'
            ? "Photo access is off. Turn it on for CivicFix in your phone's settings."
            : "Camera access is off. Turn it on for CivicFix in your phone's settings."
        );
        return false;
      }
      return true;
    } catch (err) {
      setError(`Could not ask for permission: ${err.message}`);
      return false;
    }
  };

  const handlePickImage = async (kind) => {
    try {
      setError(null);
      setPermissionError('');
      if (!(await checkPermissions(kind))) return;
      const options = {
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 1,
        exif: true,
        base64: false,
        selectionLimit: 1,
      };
      const result =
        kind === 'gallery'
          ? await ImagePicker.launchImageLibraryAsync(options)
          : await ImagePicker.launchCameraAsync(options);
      if (!result.canceled && result.assets?.length) {
        setPhoto(result.assets[0]);
        // Another photo makes it another report.
        reportId.current = newReportId();
      }
    } catch (err) {
      setError(`Could not get the photo: ${err.message}`);
    }
  };

  const clearForm = () => {
    setTitle('');
    setDescription('');
    setCategory(null);
    setPhoto(null);
    setCoords(null);
    reportId.current = newReportId();
  };

  const openIssue = (id) =>
    setTimeout(() => navigation.navigate('IssueDetail', { issueId: id }), 500);

  // Similar reports close by. If the check fails the report is simply sent.
  const findNearby = async (at) => {
    try {
      const { data } = await api.get('/api/issues/nearby', {
        params: { ...at, category, radius: 50 },
        timeout: 15000,
      });
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  };

  // A new message takes the button's place and pushes it down, on small screens
  // out of sight, so scroll to it. Only once: the page must not jump later, when
  // a photo makes it longer.
  const page = useRef(null);
  const shown = useRef(null);
  const message = error || uploadStatus;
  useEffect(() => {
    if (!message) shown.current = null;
  }, [message]);
  const showMessage = () => {
    if (shown.current === message) return;
    shown.current = message;
    page.current?.scrollToEnd({ animated: true });
  };

  const handleSubmit = async ({ checked = false } = {}) => {
    if (!photo?.uri) return setError('Add a photo of the problem first.');
    if (!category)
      return setError('Please choose what kind of problem this is');
    if (!title.trim() || !description.trim())
      return setError('Add a short title and a description.');

    try {
      setLoading(true);
      setError(null);
      setUploadStatus('Finding your location');
      const locationCoords = coords || (await requestLocation());
      setCoords(locationCoords);

      if (!checked) {
        setUploadStatus('Looking for similar reports nearby');
        const found = await findNearby(locationCoords);
        if (found.length) {
          setNearby(found);
          setUploadStatus('');
          return undefined;
        }
      }
      await sendReport(locationCoords);
    } catch (err) {
      setError(err.message || 'The report could not be sent. Try again.');
      setUploadStatus('');
    } finally {
      setLoading(false);
    }
    return undefined;
  };

  const sendReport = async (locationCoords) => {
    const formData = new FormData();
    formData.append('title', title.trim());
    formData.append('description', description.trim());
    formData.append('category', category);
    formData.append('latitude', String(locationCoords.latitude));
    formData.append('longitude', String(locationCoords.longitude));
    formData.append('client_ref', reportId.current);
    const filename =
      photo.fileName || photo.uri.split('/').pop() || 'issue.jpg';
    const extension = filename.split('.').pop()?.toLowerCase();
    const mimeType =
      photo.mimeType ||
      {
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        png: 'image/png',
        webp: 'image/webp',
        gif: 'image/gif',
      }[extension] ||
      'image/jpeg';
    formData.append('image', {
      uri: photo.uri,
      name: filename,
      type: mimeType,
    });

    setUploadStatus('Sending the photo and checking it');
    const response = await api.post('/api/issues', formData, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const issueData = response.data;

    setSuccessMessage(
      issueData?.id
        ? `Report ${referenceOf(issueData)} sent. You can follow it in My reports.`
        : 'Report sent. You can follow it in My reports.'
    );
    setUploadStatus('');
    clearForm();

    const newId = issueData?.id || issueData?.data?.id;
    if (newId) openIssue(newId);
  };

  const sendAnyway = () => {
    setNearby(null);
    handleSubmit({ checked: true });
  };

  const chooseNearby = async (issue) => {
    try {
      setError(null);
      if (!issue.is_mine && !issue.supported_by_me) {
        setSupporting(issue.id);
        await api.post(`/api/issues/${issue.id}/support`);
        setSuccessMessage('Thank you. You will be told when it changes.');
      }
      setNearby(null);
      clearForm();
      openIssue(issue.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setSupporting(null);
    }
  };

  return (
    <View style={styles.screen}>
      <ScrollView
        ref={page}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <ScreenHeader
          title="Report a problem"
          subtitle="Add a photo and a few details, and the city team takes it from there."
          style={styles.header}
        />

        <View style={styles.body}>
          {/* Opens the dialler with the number filled in; it does not call. */}
          <Pressable
            onPress={() => Linking.openURL('tel:112').catch(() => {})}
            style={styles.emergency}
            accessibilityRole="button"
            testID="emergency"
          >
            <Icon name="phone-alert-outline" size={18} color={colors.warning} />
            <Text style={[type.label, styles.emergencyText]}>
              Somebody in danger? Call 112 first.
            </Text>
          </Pressable>
          <Step
            number="1"
            title="Photo"
            hint="A recent photo taken on your phone helps the city team check the report."
          >
            {photo ? (
              <Image
                source={{ uri: photo.uri }}
                style={styles.preview}
                resizeMode="cover"
                accessibilityLabel="Selected photo"
              />
            ) : (
              <Pressable
                onPress={() => handlePickImage('camera')}
                style={styles.dropzone}
                accessibilityRole="button"
              >
                <View style={styles.dropIcon}>
                  <Icon name="camera-outline" size={26} color={colors.brand} />
                </View>
                <Text style={type.bodyStrong}>Add a photo of the problem</Text>
                <Text style={type.caption}>
                  Take one now or choose one from your gallery
                </Text>
              </Pressable>
            )}
            <View style={styles.photoButtons}>
              <Button
                variant="secondary"
                compact
                icon="camera-outline"
                title={photo ? 'Retake' : 'Take photo'}
                onPress={() => handlePickImage('camera')}
                testID="report-camera"
                style={styles.photoButton}
              />
              <Button
                variant="secondary"
                compact
                icon="image-outline"
                title={photo ? 'Choose another' : 'Gallery'}
                onPress={() => handlePickImage('gallery')}
                testID="report-gallery"
                style={styles.photoButton}
              />
            </View>
            {permissionError ? (
              <Banner tone="warning">{permissionError}</Banner>
            ) : null}
          </Step>

          <Step number="2" title="What kind of problem is it?">
            <View style={styles.grid}>
              {categories.map((item) => {
                const selected = category === item.id;
                return (
                  <Pressable
                    key={item.id}
                    testID={`category-${item.id}`}
                    onPress={() => {
                      setCategory(item.id);
                      setError(null);
                    }}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    android_ripple={{ color: 'rgba(37,99,235,0.08)' }}
                    style={[styles.tile, selected && styles.tileSelected]}
                  >
                    <Icon
                      name={CATEGORY_ICONS[item.id] || CATEGORY_ICONS.other}
                      size={24}
                      color={selected ? colors.brand : colors.ink2}
                    />
                    <Text
                      style={[
                        styles.tileText,
                        selected && styles.tileTextSelected,
                      ]}
                      numberOfLines={2}
                    >
                      {item.label}
                    </Text>
                    {selected ? (
                      <View style={styles.tileCheck}>
                        <Icon name="check" size={12} color="#ffffff" />
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </Step>

          <Step number="3" title="Details">
            <Field
              testID="report-title"
              label="Title"
              placeholder="For example: Deep pothole near the bus stop"
              value={title}
              onChangeText={setTitle}
              maxLength={TITLE_MAX}
            />
            <Field
              testID="report-description"
              label="Description"
              placeholder="What is wrong, and how is it affecting people?"
              value={description}
              onChangeText={setDescription}
              multiline
              maxLength={DESCRIPTION_MAX}
              style={styles.description}
            />
            <Text style={[type.micro, styles.counter]}>
              {description.length}/{DESCRIPTION_MAX}
            </Text>
          </Step>

          <Card style={styles.locationCard}>
            <View style={styles.locationRow}>
              <View style={styles.locationIcon}>
                <Icon name="crosshairs-gps" size={20} color={colors.brand} />
              </View>
              <View style={styles.locationText}>
                <Text style={type.bodyStrong}>Location</Text>
                <Text style={type.caption}>
                  {coords
                    ? `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`
                    : 'Your current location is added when you send the report.'}
                </Text>
              </View>
            </View>
            {coords && !MAP_AVAILABLE ? (
              <Button
                variant="ghost"
                compact
                icon="map-outline"
                title="Check in Maps"
                onPress={() => openInMaps(coords)}
                style={styles.mapLink}
              />
            ) : null}
            {coords && MAP_AVAILABLE ? (
              <MapView
                style={styles.map}
                region={{
                  latitude: coords.latitude,
                  longitude: coords.longitude,
                  latitudeDelta: 0.01,
                  longitudeDelta: 0.01,
                }}
                onPress={(event) => setCoords(event.nativeEvent.coordinate)}
              >
                <Marker
                  draggable
                  coordinate={coords}
                  onDragEnd={(event) => setCoords(event.nativeEvent.coordinate)}
                />
              </MapView>
            ) : null}
          </Card>

          {message ? (
            <View style={styles.messages} onLayout={showMessage}>
              {error ? <Banner tone="error">{error}</Banner> : null}
              {uploadStatus ? (
                <Banner tone="info">{`${uploadStatus}…`}</Banner>
              ) : null}
            </View>
          ) : null}

          <Button
            testID="report-submit"
            title={loading ? 'Sending' : 'Send report'}
            icon="send-outline"
            onPress={() => handleSubmit()}
            loading={loading}
          />
        </View>
      </ScrollView>
      <StatusBarBackdrop />
      <NearbySheet
        reports={nearby}
        busyId={supporting}
        error={nearby ? error : null}
        onChoose={chooseNearby}
        onSend={sendAnyway}
        onClose={() => setNearby(null)}
      />
      <Snackbar
        visible={!!successMessage}
        onDismiss={() => setSuccessMessage('')}
        duration={3000}
      >
        {successMessage}
      </Snackbar>
    </View>
  );
};

const styles = StyleSheet.create({
  emergency: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    backgroundColor: colors.warningSoft,
    borderColor: colors.warningLine,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm + 2,
  },
  emergencyText: { color: colors.warning, flex: 1 },
  screen: { flex: 1, backgroundColor: colors.background },
  messages: { gap: space.md },
  content: { paddingBottom: space.xxxl },
  header: { paddingBottom: space.sm },
  body: { paddingHorizontal: space.lg, gap: space.lg },

  step: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.line,
    padding: space.lg,
    gap: space.md,
  },
  stepHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm + 2 },
  stepNumber: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepNumberText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  stepHint: { marginTop: -6 },

  dropzone: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: space.xxl,
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.brandLine,
    backgroundColor: '#f8faff',
  },
  dropIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.brandSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  preview: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceAlt,
  },
  photoButtons: { flexDirection: 'row', gap: space.sm },
  photoButton: { flex: 1 },

  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  tile: {
    width: '31%',
    minHeight: 84,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    padding: space.sm,
    overflow: 'hidden',
  },
  tileSelected: {
    borderColor: colors.brand,
    backgroundColor: colors.brandSoft,
    borderWidth: 1.5,
  },
  tileText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    color: colors.ink2,
    textAlign: 'center',
  },
  tileTextSelected: { color: colors.brandPressed, fontWeight: '600' },
  tileCheck: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },

  description: { minHeight: 120 },
  counter: { alignSelf: 'flex-end', marginTop: -6, fontWeight: '400' },

  locationCard: { gap: space.md },
  locationRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  locationIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.brandSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  locationText: { flex: 1, gap: 2 },
  mapLink: { alignSelf: 'flex-start' },
  map: { height: 200, borderRadius: radius.md },

  sheetBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(15,23,42,0.45)',
  },
  sheet: {
    maxHeight: '88%',
    gap: space.md,
    padding: space.xl,
    paddingBottom: space.xxxl,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: colors.surface,
  },
  sheetIntro: { color: colors.muted, marginTop: -4 },
  sheetList: { flexGrow: 0 },
  near: {
    flexDirection: 'row',
    gap: space.md,
    paddingVertical: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.lineStrong,
  },
  nearPhoto: { width: 76, height: 76, borderRadius: radius.md },
  nearText: { flex: 1, gap: 4 },
  nearFoot: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    marginTop: 4,
  },
});

export default ReportScreen;
