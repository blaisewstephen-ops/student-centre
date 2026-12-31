import React, { useEffect, useState } from 'react';
import { useNavigation, useRoute } from '@react-navigation/native';
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { colors } from '../theme/colors';
import {
  fetchAcademicProfile,
  updateAcademicProfile,
} from '../services/academic-profile.service';
import {
  fetchAcademicCalendar,
  saveAcademicCalendar,
} from '../services/academic-calendar.service';
import type {
  AcademicProfile,
  AcademicUnitCategory,
  AcademicUnitDetail,
} from '../types/models';

const UNIT_GROUPS: {
  category: AcademicUnitCategory;
  title: string;
}[] = [
  { category: 'mainUnits', title: 'Main course units' },
  { category: 'commonUnits', title: 'Common course units' },
  { category: 'otherUnits', title: 'Other course units' },
];

function buildUnitDetails(profile: AcademicProfile): AcademicUnitDetail[] {
  return UNIT_GROUPS.flatMap(({ category }) =>
    (profile[category] || []).map((unit) => {
      const existing = profile.unitDetails?.find(
        (item) =>
          item.category === category &&
          item.unit.toLocaleLowerCase() === unit.toLocaleLowerCase(),
      );

      return {
        category,
        unit,
        ...(existing?.fullName ? { fullName: existing.fullName } : {}),
        ...(existing?.code ? { code: existing.code } : {}),
      };
    }),
  );
}

export default function SettingsScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const [academicCalendarVisible, setAcademicCalendarVisible] = useState(false);
  const [profile, setProfile] = useState<AcademicProfile | null>(null);
  const [details, setDetails] = useState<AcademicUnitDetail[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [calendarSaving, setCalendarSaving] = useState(false);
  const [durationYears, setDurationYears] = useState('');
  const [durationMonths, setDurationMonths] = useState('0');
  const [currentAcademicYear, setCurrentAcademicYear] = useState('');
  const [semestersPerYear, setSemestersPerYear] = useState('2');
  const [semesterStatus, setSemesterStatus] = useState<'active' | 'holiday'>('active');
  const [currentSemester, setCurrentSemester] = useState('1');
  const [lastSemester, setLastSemester] = useState('1');
  const [currentSemesterEndDate, setCurrentSemesterEndDate] = useState('');
  const [nextSemesterStartDate, setNextSemesterStartDate] = useState('');
  const [academicYearStartDate, setAcademicYearStartDate] = useState('');
  const [currentSemesterEndDateSource, setCurrentSemesterEndDateSource] =
    useState<'student' | 'borrowed' | 'consensus'>();
  const [nextSemesterStartDateSource, setNextSemesterStartDateSource] =
    useState<'student' | 'borrowed' | 'consensus'>();
  const [academicYearStartDateSource, setAcademicYearStartDateSource] =
    useState<'student' | 'borrowed' | 'consensus'>();

  useEffect(() => {
    if (route.params?.openAcademicCalendar) {
      setAcademicCalendarVisible(true);
      navigation.setParams({ openAcademicCalendar: undefined });
    }
  }, [route.params?.openAcademicCalendar, navigation]);

  useEffect(() => {
    let mounted = true;

    async function load() {
      try {
        const result = await fetchAcademicProfile();

        if (mounted) {
          setProfile(result);
          setDetails(buildUnitDetails(result));
          setStartedWithNoUnits(
            (result.mainUnits || []).length +
              (result.commonUnits || []).length +
              (result.otherUnits || []).length === 0,
          );
        }
      } catch {
        if (mounted) {
          Alert.alert(
            'Unable to load settings',
            'Your academic profile could not be loaded. Please try again.',
          );
        }
      } finally {
        if (mounted) setLoading(false);
      }
    }

    void load();

    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!academicCalendarVisible) return;

    let mounted = true;

    async function loadCalendar() {
      try {
        const result = await fetchAcademicCalendar();

        if (!mounted || !result.calendar) return;

        const calendar = result.calendar;
        setDurationYears(String(calendar.courseDurationYears));
        setDurationMonths(String(calendar.courseDurationMonths));
        setCurrentAcademicYear(calendar.currentAcademicYear);
        setSemestersPerYear(String(calendar.semestersPerYear));
        setSemesterStatus(calendar.semesterStatus);
        setCurrentSemester(String(calendar.currentSemester ?? 1));
        setLastSemester(String(calendar.lastCompletedSemester ?? 1));
        setCurrentSemesterEndDate(calendar.currentSemesterEndDate ?? '');
        setNextSemesterStartDate(calendar.nextSemesterStartDate ?? '');
        setAcademicYearStartDate(calendar.academicYearStartDate ?? '');
        setCurrentSemesterEndDateSource(calendar.currentSemesterEndDateSource);
        setNextSemesterStartDateSource(calendar.nextSemesterStartDateSource);
        setAcademicYearStartDateSource(calendar.academicYearStartDateSource);
      } catch (error) {
        if (mounted) {
          Alert.alert(
            'Unable to load calendar',
            (error as any)?.response?.data?.message ||
              'Please try opening the academic calendar again.',
          );
        }
      }
    }

    void loadCalendar();

    return () => {
      mounted = false;
    };
  }, [academicCalendarVisible]);

  const handleSaveAcademicCalendar = async () => {
    if (calendarSaving) return;

    const years = Number(durationYears);
    const months = Number(durationMonths);
    const semesters = Number(semestersPerYear);

    const draft: any = {
      courseDurationYears: years,
      courseDurationMonths: months,
      currentAcademicYear: currentAcademicYear.trim(),
      semestersPerYear: semesters,
      semesterStatus,
      timezone: 'Africa/Nairobi',
    };

    if (semesterStatus === 'active') {
      draft.currentSemester = Number(currentSemester);
      if (currentSemesterEndDate.trim()) {
        draft.currentSemesterEndDate = currentSemesterEndDate.trim();
      }
    } else {
      draft.lastCompletedSemester = Number(lastSemester);

      if (Number(lastSemester) >= semesters) {
        if (academicYearStartDate.trim()) {
          draft.academicYearStartDate = academicYearStartDate.trim();
        }
      } else {
        if (nextSemesterStartDate.trim()) {
          draft.nextSemesterStartDate = nextSemesterStartDate.trim();
        }
      }
    }

    setCalendarSaving(true);

    try {
      await saveAcademicCalendar(draft);
      setAcademicCalendarVisible(false);
      navigation.navigate('AppTabs', { screen: 'HomeTab' });
      Alert.alert('Calendar saved', 'Your academic calendar has been saved.');
    } catch (error) {
      Alert.alert(
        'Unable to save calendar',
        (error as any)?.response?.data?.message ||
          'Please check your entries and try again.',
      );
    } finally {
      setCalendarSaving(false);
    }
  };

  const updateDetail = (
    category: AcademicUnitCategory,
    unit: string,
    field: 'fullName' | 'code',
    value: string,
  ) => {
    setDetails((current) =>
      current.map((item) =>
        item.category === category &&
        item.unit.toLocaleLowerCase() === unit.toLocaleLowerCase()
          ? { ...item, [field]: value }
          : item,
      ),
    );
  };

  const [newUnitInputs, setNewUnitInputs] = useState<
    Record<AcademicUnitCategory, { name: string; code: string }>
  >({
    mainUnits: { name: '', code: '' },
    commonUnits: { name: '', code: '' },
    otherUnits: { name: '', code: '' },
  });
  const [addedUnits, setAddedUnits] = useState<string[]>([]);
  const [startedWithNoUnits, setStartedWithNoUnits] = useState(false);

  const unitKey = (category: AcademicUnitCategory, unit: string) =>
    `${category}:${unit.toLocaleLowerCase()}`;

  const setNewUnitInput = (
    category: AcademicUnitCategory,
    field: 'name' | 'code',
    value: string,
  ) => {
    setNewUnitInputs((current) => ({
      ...current,
      [category]: { ...current[category], [field]: value },
    }));
  };

  const handleAddUnit = (category: AcademicUnitCategory) => {
    if (!profile) return;

    const name = newUnitInputs[category].name.trim();
    const code = newUnitInputs[category].code.trim();

    if (!name) {
      Alert.alert(
        'Course unit name needed',
        'Enter the full course unit name. A course code alone is not enough.',
      );
      return;
    }
    if (name.length > 60) {
      Alert.alert('Name too long', 'Course unit names must be 60 characters or fewer.');
      return;
    }
    if (code.length > 40) {
      Alert.alert('Code too long', 'Course unit codes must be 40 characters or fewer.');
      return;
    }
    if ((profile[category] || []).length >= 20) {
      Alert.alert('Limit reached', 'You can add up to 20 units in each group.');
      return;
    }
    const duplicate = UNIT_GROUPS.some(({ category: group }) =>
      (profile[group] || []).some(
        (existing) => existing.toLocaleLowerCase() === name.toLocaleLowerCase(),
      ),
    );
    if (duplicate) {
      Alert.alert('Already added', 'That unit is already in your list.');
      return;
    }

    setProfile({ ...profile, [category]: [...(profile[category] || []), name] });
    setDetails((current) => [
      ...current,
      { category, unit: name, fullName: name, ...(code ? { code } : {}) },
    ]);
    setAddedUnits((current) => [...current, unitKey(category, name)]);
    setNewUnitInputs((current) => ({ ...current, [category]: { name: '', code: '' } }));
  };

  const handleRemoveAddedUnit = (category: AcademicUnitCategory, unit: string) => {
    setProfile((current) =>
      current
        ? { ...current, [category]: (current[category] || []).filter((item) => item !== unit) }
        : current,
    );
    setDetails((current) =>
      current.filter((item) => !(item.category === category && item.unit === unit)),
    );
    setAddedUnits((current) => current.filter((key) => key !== unitKey(category, unit)));
  };

  const handleSave = async () => {
    if (!profile || saving) return;

    const unitDetails = details.flatMap((item) => {
      const fullName = item.fullName?.trim();
      const code = item.code?.trim();

      if (!fullName && !code) return [];

      return [{
        category: item.category,
        unit: item.unit,
        ...(fullName ? { fullName } : {}),
        ...(code ? { code } : {}),
      }];
    });

    setSaving(true);

    try {
      const saved = await updateAcademicProfile({
        country: profile.country,
        institution: profile.institution,
        ...(profile.institutionCategory
          ? { institutionCategory: profile.institutionCategory }
          : {}),
        levelOfStudy: profile.levelOfStudy,
        yearOfStudy: profile.yearOfStudy,
        program: profile.program,
        mainUnits: profile.mainUnits || [],
        commonUnits: profile.commonUnits || [],
        otherUnits: profile.otherUnits || [],
        ...(profile.subjectCombinations
          ? { subjectCombinations: profile.subjectCombinations }
          : {}),
        unitDetails,
      });

      setProfile(saved);
      setDetails(buildUnitDetails(saved));
      setAddedUnits([]);

      const savedCount =
        (saved.mainUnits || []).length +
        (saved.commonUnits || []).length +
        (saved.otherUnits || []).length;

      if (startedWithNoUnits && savedCount > 0) {
        setStartedWithNoUnits(false);
        navigation.navigate('AppTabs', { screen: 'HomeTab' });
        Alert.alert('Units saved', 'Your course units are in and will sync across the app.');
        return;
      }

      Alert.alert(
        'Settings saved',
        'Your course unit details have been updated.',
      );
    } catch (error) {
      const message =
        (error as any)?.response?.data?.message ||
        'Your course unit details could not be saved. Please try again.';

      Alert.alert('Save failed', message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.loadingText}>Loading settings...</Text>
      </View>
    );
  }

  if (!profile) {
    return (
      <View style={styles.centered}>
        <Text style={styles.emptyText}>
          Your academic profile is unavailable.
        </Text>
      </View>
    );
  }

  const totalUnits =
    profile.mainUnits.length +
    profile.commonUnits.length +
    profile.otherUnits.length;

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.navigate('AppTabs')}
          style={styles.headerIcon}
          accessibilityLabel="Back to main screen"
        >
          <Ionicons name="arrow-back" size={23} color={colors.primary} />
        </TouchableOpacity>

        <View style={styles.headerText}>
          <Text style={styles.title}>Settings</Text>
          <Text style={styles.subtitle}>Course unit information</Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <TouchableOpacity
          style={styles.academicCalendarButton}
          onPress={() => setAcademicCalendarVisible(true)}
          activeOpacity={0.85}
        >
          <Ionicons name="calendar-outline" size={20} color="#FFFFFF" />
          <Text style={styles.academicCalendarButtonText}>Academic calendar</Text>
        </TouchableOpacity>

        <View style={styles.introCard}>
          <Text style={styles.introTitle}>Your course units</Text>
          <Text style={styles.introText}>
            Add or update the full name and course code for each unit.
            These details help Student Centre recognise your units
            consistently across academic features.
          </Text>
          <Text style={styles.countText}>
            {totalUnits} course unit{totalUnits === 1 ? '' : 's'} in your profile
          </Text>
        </View>

        {UNIT_GROUPS.map(({ category, title }) => {
          const units = profile[category] || [];

          return (
            <View key={category} style={styles.section}>
              <Text style={styles.sectionTitle}>{title}</Text>

              <View style={styles.addUnitBox}>
                <TextInput
                  value={newUnitInputs[category].name}
                  onChangeText={(value) => setNewUnitInput(category, 'name', value)}
                  placeholder="Full course unit name (required)"
                  placeholderTextColor={colors.textSecondary}
                  maxLength={60}
                  returnKeyType="next"
                  style={[styles.input, styles.addUnitNameInput]}
                />
                <View style={styles.addUnitRow}>
                  <TextInput
                    value={newUnitInputs[category].code}
                    onChangeText={(value) => setNewUnitInput(category, 'code', value)}
                    placeholder="Course unit code (optional)"
                    placeholderTextColor={colors.textSecondary}
                    autoCapitalize="characters"
                    maxLength={40}
                    returnKeyType="done"
                    onSubmitEditing={() => handleAddUnit(category)}
                    style={[styles.input, styles.addUnitCodeInput]}
                  />
                  <TouchableOpacity
                    style={styles.addUnitButton}
                    onPress={() => handleAddUnit(category)}
                    accessibilityRole="button"
                    accessibilityLabel={`Add a unit to ${title.toLowerCase()}`}
                  >
                    <Ionicons name="add" size={24} color={colors.white} />
                  </TouchableOpacity>
                </View>
              </View>

              {units.length === 0 ? (
                <Text style={styles.emptyGroup}>No units in this group.</Text>
              ) : (
                units.map((unit) => {
                  const detail = details.find(
                    (item) =>
                      item.category === category &&
                      item.unit.toLocaleLowerCase() === unit.toLocaleLowerCase(),
                  );

                  return (
                    <View key={`${category}:${unit}`} style={styles.unitCard}>
                      <View style={styles.unitTitleRow}>
                        <Text style={[styles.unitTitle, styles.unitTitleText]}>{unit}</Text>
                        {addedUnits.includes(unitKey(category, unit)) ? (
                          <TouchableOpacity
                            onPress={() => handleRemoveAddedUnit(category, unit)}
                            accessibilityRole="button"
                            accessibilityLabel={`Remove ${unit}`}
                            hitSlop={8}
                          >
                            <Ionicons name="close-circle" size={22} color={colors.textSecondary} />
                          </TouchableOpacity>
                        ) : null}
                      </View>

                      <Text style={styles.fieldLabel}>Full course unit name</Text>
                      <TextInput
                        value={detail?.fullName || ''}
                        onChangeText={(value) =>
                          updateDetail(category, unit, 'fullName', value)
                        }
                        placeholder="Enter the full course unit name"
                        placeholderTextColor={colors.textSecondary}
                        maxLength={120}
                        style={styles.input}
                      />

                      <Text style={styles.fieldLabel}>Course unit code</Text>
                      <TextInput
                        value={detail?.code || ''}
                        onChangeText={(value) =>
                          updateDetail(category, unit, 'code', value)
                        }
                        placeholder="Enter the course unit code"
                        placeholderTextColor={colors.textSecondary}
                        autoCapitalize="characters"
                        maxLength={40}
                        style={styles.input}
                      />
                    </View>
                  );
                })
              )}
            </View>
          );
        })}

        <TouchableOpacity
          style={[styles.saveButton, saving && styles.disabledButton]}
          onPress={handleSave}
          disabled={saving}
        >
          {saving ? (
            <ActivityIndicator color={colors.white} />
          ) : (
            <Text style={styles.saveButtonText}>Save course unit details</Text>
          )}
        </TouchableOpacity>
      </ScrollView>

      <Modal
        visible={academicCalendarVisible}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setAcademicCalendarVisible(false)}
      >
        <View style={styles.container}>
          <View style={styles.header}>
            <TouchableOpacity
              onPress={() => setAcademicCalendarVisible(false)}
              style={styles.headerIcon}
              accessibilityLabel="Close academic calendar"
            >
              <Ionicons name="close" size={24} color={colors.primary} />
            </TouchableOpacity>
            <View style={styles.headerText}>
              <Text style={styles.title}>Academic Calendar</Text>
              <Text style={styles.subtitle}>Your academic schedule</Text>
            </View>
          </View>

          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.introCard}>
              <Text style={styles.introTitle}>Academic information</Text>
              <Text style={styles.introText}>
                These details help Student Centre coordinate semester dates
                and academic reminders.
              </Text>
            </View>

            <Text style={styles.fieldLabel}>Year of study</Text>
            <TextInput
              value={profile?.yearOfStudy || ''}
              editable={false}
              style={[styles.input, { opacity: 0.7 }]}
            />

            <Text style={styles.fieldLabel}>Course duration (years)</Text>
            <TextInput
              value={durationYears}
              onChangeText={setDurationYears}
              placeholder="e.g. 3"
              placeholderTextColor={colors.textSecondary}
              keyboardType="number-pad"
              style={styles.input}
            />

            <Text style={styles.fieldLabel}>Additional months</Text>
            <TextInput
              value={durationMonths}
              onChangeText={setDurationMonths}
              placeholder="0 to 11"
              placeholderTextColor={colors.textSecondary}
              keyboardType="number-pad"
              style={styles.input}
            />

            <Text style={styles.fieldLabel}>Current academic year</Text>
            <TextInput
              value={currentAcademicYear}
              onChangeText={setCurrentAcademicYear}
              placeholder="e.g. 2026/2027"
              placeholderTextColor={colors.textSecondary}
              style={styles.input}
            />

            <Text style={styles.fieldLabel}>
              Number of semesters per academic year
            </Text>
            <TextInput
              value={semestersPerYear}
              onChangeText={setSemestersPerYear}
              placeholder="e.g. 2"
              placeholderTextColor={colors.textSecondary}
              keyboardType="number-pad"
              style={styles.input}
            />

            <Text style={styles.fieldLabel}>Current semester status</Text>
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 18 }}>
              {(['active', 'holiday'] as const).map((status) => (
                <TouchableOpacity
                  key={status}
                  onPress={() => setSemesterStatus(status)}
                  style={{
                    flex: 1,
                    padding: 13,
                    borderRadius: 9,
                    alignItems: 'center',
                    backgroundColor:
                      semesterStatus === status ? colors.primary : colors.surfaceLight,
                    borderWidth: 1,
                    borderColor: colors.border,
                  }}
                >
                  <Text
                    style={{
                      color: semesterStatus === status ? colors.white : colors.textPrimary,
                      fontWeight: '700',
                    }}
                  >
                    {status === 'active' ? 'Active' : 'Holiday'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {semesterStatus === 'active' ? (
              <>
                <Text style={styles.fieldLabel}>Current semester</Text>
                <TextInput
                  value={currentSemester}
                  onChangeText={setCurrentSemester}
                  placeholder="e.g. 1"
                  placeholderTextColor={colors.textSecondary}
                  keyboardType="number-pad"
                  style={styles.input}
                />

                <Text style={styles.fieldLabel}>
                  Current semester ending date (YYYY-MM-DD)
                </Text>
                <TextInput
                  value={currentSemesterEndDate}
                  onChangeText={(value) => {
                    setCurrentSemesterEndDate(value);
                    setCurrentSemesterEndDateSource(value.trim() ? 'student' : undefined);
                  }}
                  placeholder="e.g. 2027-03-30"
                  placeholderTextColor={colors.textSecondary}
                  autoCapitalize="none"
                  style={styles.input}
                />
                <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: -8, marginBottom: 10 }}>
                  {currentSemesterEndDateSource === 'borrowed'
                    ? 'Suggested by compatible students'
                    : currentSemesterEndDateSource === 'consensus'
                      ? 'Adjusted using student consensus'
                      : currentSemesterEndDateSource === 'student'
                        ? 'Entered by you'
                        : 'Optional — leave blank if unknown'}
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.fieldLabel}>Last completed semester</Text>
                <TextInput
                  value={lastSemester}
                  onChangeText={setLastSemester}
                  placeholder="e.g. 1"
                  placeholderTextColor={colors.textSecondary}
                  keyboardType="number-pad"
                  style={styles.input}
                />

                {Number(lastSemester) >= Number(semestersPerYear) ? (
                  <>
                    <Text style={styles.fieldLabel}>
                      Next academic year starting date (YYYY-MM-DD)
                    </Text>
                    <TextInput
                      value={academicYearStartDate}
                      onChangeText={(value) => {
                        setAcademicYearStartDate(value);
                        setAcademicYearStartDateSource(value.trim() ? 'student' : undefined);
                      }}
                      placeholder="e.g. 2027-09-01"
                      placeholderTextColor={colors.textSecondary}
                      autoCapitalize="none"
                      style={styles.input}
                    />
                    <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: -8, marginBottom: 10 }}>
                      {academicYearStartDateSource === 'borrowed'
                        ? 'Suggested by compatible students'
                        : academicYearStartDateSource === 'consensus'
                          ? 'Adjusted using student consensus'
                          : academicYearStartDateSource === 'student'
                            ? 'Entered by you'
                            : 'Optional — leave blank if unknown'}
                    </Text>
                  </>
                ) : (
                  <>
                    <Text style={styles.fieldLabel}>
                      Next semester starting date (YYYY-MM-DD)
                    </Text>
                    <TextInput
                      value={nextSemesterStartDate}
                      onChangeText={(value) => {
                        setNextSemesterStartDate(value);
                        setNextSemesterStartDateSource(value.trim() ? 'student' : undefined);
                      }}
                      placeholder="e.g. 2027-05-03"
                      placeholderTextColor={colors.textSecondary}
                      autoCapitalize="none"
                      style={styles.input}
                    />
                    <Text style={{ color: colors.textSecondary, fontSize: 12, marginTop: -8, marginBottom: 10 }}>
                      {nextSemesterStartDateSource === 'borrowed'
                        ? 'Suggested by compatible students'
                        : nextSemesterStartDateSource === 'consensus'
                          ? 'Adjusted using student consensus'
                          : nextSemesterStartDateSource === 'student'
                            ? 'Entered by you'
                            : 'Optional — leave blank if unknown'}
                    </Text>
                  </>
                )}
              </>
            )}

            <View style={styles.introCard}>
              <Text style={styles.introTitle}>Calendar reminders</Text>
              <Text style={styles.introText}>
                You'll receive reminders before semesters begin and end,
                as well as notifications when those dates arrive.
              </Text>
            </View>

            <TouchableOpacity
              style={styles.saveButton}
              onPress={handleSaveAcademicCalendar}
              disabled={calendarSaving}
            >
              {calendarSaving ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.saveButtonText}>Save academic calendar</Text>
              )}
            </TouchableOpacity>
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  addUnitBox: {
    marginBottom: 10,
  },
  addUnitNameInput: {
    marginBottom: 8,
  },
  addUnitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  addUnitCodeInput: {
    flex: 1,
    marginBottom: 0,
  },
  addUnitButton: {
    width: 46,
    height: 46,
    borderRadius: 10,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unitTitleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  unitTitleText: {
    flex: 1,
  },
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
    padding: 24,
  },
  loadingText: {
    marginTop: 12,
    color: colors.textSecondary,
  },
  emptyText: {
    color: colors.textPrimary,
    fontSize: 15,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 16,
    backgroundColor: colors.surfaceLight,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerIcon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  headerText: {
    marginLeft: 12,
  },
  title: {
    fontSize: 21,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  subtitle: {
    fontSize: 13,
    color: colors.textSecondary,
    marginTop: 2,
  },
  content: {
    padding: 16,
    paddingBottom: 36,
  },
  academicCalendarButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
    marginBottom: 16,
  },
  academicCalendarButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    marginLeft: 10,
  },
  introCard: {
    backgroundColor: colors.surfaceLight,
    borderRadius: 12,
    padding: 16,
    marginBottom: 20,
  },
  introTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 7,
  },
  introText: {
    color: colors.textSecondary,
    fontSize: 14,
    lineHeight: 21,
  },
  countText: {
    color: colors.primaryDark,
    fontWeight: '600',
    marginTop: 12,
    fontSize: 13,
  },
  section: {
    marginBottom: 20,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 10,
  },
  emptyGroup: {
    color: colors.textSecondary,
    fontSize: 13,
    paddingVertical: 8,
  },
  unitCard: {
    backgroundColor: colors.surfaceLight,
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  unitTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.textPrimary,
    marginBottom: 12,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
    marginBottom: 6,
  },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: colors.textPrimary,
    backgroundColor: colors.white,
    fontSize: 14,
    marginBottom: 13,
  },
  saveButton: {
    minHeight: 50,
    borderRadius: 10,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  disabledButton: {
    opacity: 0.65,
  },
  saveButtonText: {
    color: colors.white,
    fontSize: 15,
    fontWeight: '700',
  },
});
