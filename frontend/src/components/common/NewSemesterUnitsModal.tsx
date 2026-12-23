import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  fetchAcademicProfile,
  updateAcademicProfile,
} from '../../services/academic-profile.service';
import { colors } from '../../theme/colors';

type UnitCategory = 'mainUnits' | 'commonUnits' | 'otherUnits';

interface UnitRow {
  key: number;
  name: string;
  code: string;
  category: UnitCategory;
}

const CATEGORIES: { value: UnitCategory; label: string }[] = [
  { value: 'mainUnits', label: 'Main' },
  { value: 'commonUnits', label: 'Common' },
  { value: 'otherUnits', label: 'Other' },
];

let nextRowKey = 1;
const newRow = (): UnitRow => ({
  key: nextRowKey++,
  name: '',
  code: '',
  category: 'mainUnits',
});

interface Props {
  visible: boolean;
  onBack: () => void;
  onSaved: () => void;
}

export default function NewSemesterUnitsModal({ visible, onBack, onSaved }: Props) {
  const insets = useSafeAreaInsets();
  const [rows, setRows] = useState<UnitRow[]>([newRow()]);
  const [yearOfStudy, setYearOfStudy] = useState('');
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!visible) return;
    let active = true;
    setLoadingProfile(true);
    setError('');
    fetchAcademicProfile()
      .then((profile) => {
        if (active) setYearOfStudy(profile.yearOfStudy || '');
      })
      .catch(() => {
        if (active) setError('We could not load your details. Check your connection and try again.');
      })
      .finally(() => {
        if (active) setLoadingProfile(false);
      });
    return () => {
      active = false;
    };
  }, [visible]);

  function updateRow(key: number, patch: Partial<UnitRow>) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
    setError('');
  }

  function removeRow(key: number) {
    setRows((current) => (current.length > 1 ? current.filter((row) => row.key !== key) : current));
  }

  async function save() {
    if (saving) return;

    const filled = rows.filter((row) => row.name.trim() || row.code.trim());
    if (!filled.length) {
      setError('Add at least one course unit.');
      return;
    }

    const seen = new Set<string>();
    const counts: Record<UnitCategory, number> = { mainUnits: 0, commonUnits: 0, otherUnits: 0 };
    for (const row of filled) {
      const name = row.name.trim();
      const code = row.code.trim();
      if (!name || !code) {
        setError('Each unit needs both a name and a code.');
        return;
      }
      if (name.length > 60) {
        setError('Unit names must be 60 characters or fewer.');
        return;
      }
      if (code.length > 40) {
        setError('Unit codes must be 40 characters or fewer.');
        return;
      }
      const key = name.toLocaleLowerCase();
      if (seen.has(key)) {
        setError(`"${name}" is listed twice.`);
        return;
      }
      seen.add(key);
      counts[row.category] += 1;
      if (counts[row.category] > 20) {
        setError('You can add up to 20 units in each group.');
        return;
      }
    }

    setSaving(true);
    setError('');
    try {
      const profile: any = await fetchAcademicProfile();
      const lists: Record<UnitCategory, string[]> = { mainUnits: [], commonUnits: [], otherUnits: [] };
      const unitDetails: { category: UnitCategory; unit: string; fullName: string; code: string }[] = [];

      for (const row of filled) {
        const name = row.name.trim();
        lists[row.category].push(name);
        unitDetails.push({ category: row.category, unit: name, fullName: name, code: row.code.trim() });
      }

      await updateAcademicProfile({
        country: profile.country,
        institution: profile.institution,
        ...(profile.institutionCategory ? { institutionCategory: profile.institutionCategory } : {}),
        levelOfStudy: profile.levelOfStudy,
        yearOfStudy: yearOfStudy.trim() || profile.yearOfStudy,
        program: profile.program,
        ...(profile.subjectCombinations && profile.subjectCombinations.length
          ? { subjectCombinations: profile.subjectCombinations }
          : {}),
        mainUnits: lists.mainUnits,
        commonUnits: lists.commonUnits,
        otherUnits: lists.otherUnits,
        unitDetails,
      } as any);

      setRows([newRow()]);
      onSaved();
    } catch (err) {
      setError(
        (err as any)?.response?.data?.message ||
          'We could not save your units. Check your connection and try again.'
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onBack}>
      <KeyboardAvoidingView
        style={[styles.container, { paddingTop: insets.top }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <TouchableOpacity accessibilityRole="button" onPress={onBack} hitSlop={12}>
            <Ionicons name="arrow-back" size={24} color={colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Enrol your new units</Text>
          <View style={{ width: 24 }} />
        </View>

        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.intro}>
            Add the course units you are taking this semester. Your previous units stay safely in your academic history.
          </Text>

          <Text style={styles.label}>Year of study</Text>
          {loadingProfile ? (
            <ActivityIndicator color={colors.primary} style={{ alignSelf: 'flex-start', marginBottom: 12 }} />
          ) : (
            <TextInput
              style={styles.input}
              value={yearOfStudy}
              onChangeText={(value) => {
                setYearOfStudy(value);
                setError('');
              }}
              placeholder="e.g. Year 2"
              placeholderTextColor={colors.textSecondary}
              maxLength={30}
            />
          )}

          {rows.map((row, index) => (
            <View key={row.key} style={styles.card}>
              <View style={styles.cardHeader}>
                <Text style={styles.cardTitle}>Unit {index + 1}</Text>
                {rows.length > 1 ? (
                  <TouchableOpacity
                    accessibilityLabel={`Remove unit ${index + 1}`}
                    onPress={() => removeRow(row.key)}
                    hitSlop={10}
                  >
                    <Ionicons name="trash-outline" size={20} color={colors.textSecondary} />
                  </TouchableOpacity>
                ) : null}
              </View>

              <View style={styles.chips}>
                {CATEGORIES.map((category) => {
                  const selected = row.category === category.value;
                  return (
                    <TouchableOpacity
                      key={category.value}
                      onPress={() => updateRow(row.key, { category: category.value })}
                      style={[styles.chip, selected && styles.chipSelected]}
                    >
                      <Text style={[styles.chipText, selected && styles.chipTextSelected]}>
                        {category.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <TextInput
                style={styles.input}
                value={row.name}
                onChangeText={(value) => updateRow(row.key, { name: value })}
                placeholder="Unit name"
                placeholderTextColor={colors.textSecondary}
                maxLength={60}
              />
              <TextInput
                style={styles.input}
                value={row.code}
                onChangeText={(value) => updateRow(row.key, { code: value })}
                placeholder="Unit code"
                placeholderTextColor={colors.textSecondary}
                autoCapitalize="characters"
                maxLength={40}
              />
            </View>
          ))}

          <TouchableOpacity
            accessibilityRole="button"
            style={styles.addButton}
            onPress={() => setRows((current) => [...current, newRow()])}
          >
            <Ionicons name="add" size={22} color={colors.primary} />
            <Text style={styles.addButtonText}>Add another unit</Text>
          </TouchableOpacity>

          {error ? <Text style={styles.error}>{error}</Text> : null}
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 12) }]}>
          <TouchableOpacity
            accessibilityRole="button"
            style={[styles.saveButton, saving && { opacity: 0.7 }]}
            onPress={save}
            disabled={saving}
          >
            {saving ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.saveButtonText}>Save units</Text>}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  headerTitle: { color: colors.textPrimary, fontSize: 19, fontWeight: '700' },
  content: { paddingHorizontal: 16, paddingBottom: 24 },
  intro: { color: colors.textSecondary, fontSize: 15, lineHeight: 22, marginBottom: 18 },
  label: { color: colors.textPrimary, fontSize: 14, fontWeight: '600', marginBottom: 8 },
  input: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 12,
    color: colors.textPrimary,
    fontSize: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 12,
  },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    marginTop: 8,
    marginBottom: 6,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  cardTitle: { color: colors.textPrimary, fontSize: 15, fontWeight: '700' },
  chips: { flexDirection: 'row', marginBottom: 12 },
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 6,
    marginRight: 8,
  },
  chipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
  chipTextSelected: { color: '#FFFFFF' },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: colors.primary,
    paddingVertical: 12,
    marginTop: 10,
  },
  addButtonText: { color: colors.primary, fontSize: 15, fontWeight: '700', marginLeft: 6 },
  error: { color: '#D93025', fontSize: 14, lineHeight: 20, marginTop: 14, textAlign: 'center' },
  footer: {
    paddingHorizontal: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.background,
  },
  saveButton: {
    backgroundColor: colors.primary,
    borderRadius: 999,
    paddingVertical: 15,
    alignItems: 'center',
  },
  saveButtonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
});
