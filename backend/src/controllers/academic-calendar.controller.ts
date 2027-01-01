import { Request, Response } from 'express';
import { AcademicCalendar } from '../models/AcademicCalendar';
import { AcademicProfile } from '../models/AcademicProfile';
import {
  findBorrowedDateSuggestion,
  type BorrowingCandidate,
  type BorrowingCalendar,
  type BorrowingProfile,
} from '../services/academic-calendar-borrowing.service';

const BORROWING_PROFILE_LIMIT = 200;

function escapedNormalizedRegex(value: string): RegExp {
  const pattern = value.trim()
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\s+/g, '\\s+');

  return new RegExp(`^${pattern}$`, 'i');
}

export async function tryBorrowApplicableDate(
  userId: string,
  recipientProfile: any,
  recipientCalendar: any,
): Promise<any> {
  try {
    const recipient = recipientCalendar as BorrowingCalendar;
    const recipientIdentity: BorrowingProfile = {
      ...recipientProfile,
      semestersPerYear: recipient.semestersPerYear,
      courseDurationYears: recipient.courseDurationYears,
      courseDurationMonths: recipient.courseDurationMonths,
    };

    const targetField = recipient.semesterStatus === 'active'
      ? 'currentSemesterEndDate'
      : recipient.lastCompletedSemester === recipient.semestersPerYear
        ? 'academicYearStartDate'
        : 'nextSemesterStartDate';

    if (recipientCalendar[targetField]) return recipientCalendar;

    const profileQuery: Record<string, unknown> = {
      user: { $ne: userId },
    };

    if (recipientProfile.institutionId) {
      profileQuery.institutionId = recipientProfile.institutionId;
    } else {
      profileQuery.institutionId = { $in: [null] };
      profileQuery.country = escapedNormalizedRegex(
        String(recipientProfile.country || '')
      );
      profileQuery.institution = escapedNormalizedRegex(
        String(recipientProfile.institution || '')
      );
    }

    const matchingProfiles = await AcademicProfile.find(profileQuery)
      .select('user institutionId country institution')
      .limit(BORROWING_PROFILE_LIMIT + 1)
      .lean();

    // Fail closed if the candidate set may be incomplete.
    if (matchingProfiles.length > BORROWING_PROFILE_LIMIT) {
      return recipientCalendar;
    }

    const profiles = matchingProfiles.filter((candidate: any) =>
      candidate.user && String(candidate.user) !== String(userId)
    );

    if (!profiles.length) return recipientCalendar;

    const candidateCalendars = await AcademicCalendar.find({
      user: { $in: profiles.map((candidate: any) => candidate.user) },
    })
      .select(
        'user currentAcademicYear semestersPerYear courseDurationYears courseDurationMonths semesterStatus currentSemester lastCompletedSemester currentSemesterEndDate currentSemesterEndDateSource currentSemesterEndCycleKey nextSemesterStartDate nextSemesterStartDateSource nextSemesterStartCycleKey academicYearStartDate academicYearStartDateSource academicYearStartCycleKey'
      )
      .lean();

    const profilesByUser = new Map(
      profiles.map((candidate: any) => [String(candidate.user), candidate])
    );

    const candidates: BorrowingCandidate[] =
      candidateCalendars.flatMap((candidateCalendar: any) => {
        const candidateProfile = profilesByUser.get(
          String(candidateCalendar.user)
        );

        if (!candidateProfile) return [];

        const donorCalendar = candidateCalendar as BorrowingCalendar;

        return [{
          profile: {
            ...candidateProfile,
            semestersPerYear: donorCalendar.semestersPerYear,
            courseDurationYears: donorCalendar.courseDurationYears,
            courseDurationMonths: donorCalendar.courseDurationMonths,
          } as BorrowingProfile,
          calendar: donorCalendar,
        }];
      });

    const suggestion = findBorrowedDateSuggestion(
      recipientIdentity,
      recipient,
      candidates,
    );

    if (!suggestion) return recipientCalendar;

    const cycleFilter: Record<string, unknown> = {
      user: userId,
      semesterStatus: recipient.semesterStatus,
      currentAcademicYear: recipient.currentAcademicYear,
      semestersPerYear: recipient.semestersPerYear,
      courseDurationYears: recipient.courseDurationYears,
      courseDurationMonths: recipient.courseDurationMonths,
      [targetField]: { $in: [null, ''] },
    };

    if (recipient.semesterStatus === 'active') {
      cycleFilter.currentSemester = recipient.currentSemester;
    } else {
      cycleFilter.lastCompletedSemester = recipient.lastCompletedSemester;
    }

    const cycleKeyField =
      suggestion.field === 'currentSemesterEndDate'
        ? 'currentSemesterEndCycleKey'
        : suggestion.field === 'nextSemesterStartDate'
          ? 'nextSemesterStartCycleKey'
          : 'academicYearStartCycleKey';

    const updatedCalendar = await AcademicCalendar.findOneAndUpdate(
      cycleFilter,
      {
        $set: {
          [suggestion.field]: suggestion.date,
          [`${suggestion.field}Source`]: 'borrowed',
          [cycleKeyField]: suggestion.cycleKey,
        },
      },
      { new: true, runValidators: true },
    );

    if (updatedCalendar) return updatedCalendar;

    // Another request may have filled or changed the date concurrently.
    return await AcademicCalendar.findOne({ user: userId });
  } catch (error) {
    // Borrowing must never turn a successful calendar save into a failure.
    console.error(
      '[AcademicCalendar] Borrowing suggestion skipped:',
      error
    );
    return recipientCalendar;
  }
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const [year, month, day] = value.split('-').map(Number);

  if (year < 1000) return false;

  const date = new Date(Date.UTC(year, month - 1, day));

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() + 1 === month &&
    date.getUTCDate() === day
  );
}

function optionalDate(value: unknown): string | undefined | null {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }

  return validDate(value) ? value : null;
}

function semesterCycleKey(academicYear: string, semester: number): string {
  return `${academicYear}-S${semester}`;
}

function nextAcademicYearStartKey(academicYear: string): string {
  const nextStartYear = Number(academicYear.slice(0, 4)) + 1;
  return `${nextStartYear}/${nextStartYear + 1}-YEAR_START`;
}

function validTimezone(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 100) return false;

  try {
    new Intl.DateTimeFormat('en', { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

function validSemester(value: unknown, maximum: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= maximum
  );
}

export async function getMyAcademicCalendar(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: 'Unauthorized.' });
    }

    const [profile, calendar] = await Promise.all([
      AcademicProfile.findOne({ user: userId }).select('yearOfStudy'),
      AcademicCalendar.findOne({ user: userId }),
    ]);

    if (!profile) {
      return res.status(404).json({ message: 'Academic profile not found.' });
    }

    return res.status(200).json({
      yearOfStudy: profile.yearOfStudy,
      calendar,
    });
  } catch (error) {
    console.error('[AcademicCalendar] Get error:', error);
    return res.status(500).json({
      message: 'Unable to load the academic calendar.',
    });
  }
}

export async function saveMyAcademicCalendar(req: Request, res: Response) {
  try {
    const userId = req.user?.userId;

    if (!userId) {
      return res.status(401).json({ message: 'Unauthorized.' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};

    const years = body.courseDurationYears;
    const months = body.courseDurationMonths;
    const academicYear = body.currentAcademicYear;
    const semesters = body.semestersPerYear;
    const status = body.semesterStatus;
    const timezone = body.timezone ?? 'Africa/Nairobi';

    if (
      !Number.isInteger(years) || years < 0 || years > 20 ||
      !Number.isInteger(months) || months < 0 || months > 11 ||
      (years === 0 && months === 0)
    ) {
      return res.status(400).json({
        message: 'Enter a valid total course duration.',
      });
    }

    if (
      typeof academicYear !== 'string' ||
      !/^(\d{4})\/(\d{4})$/.test(academicYear) ||
      Number(academicYear.slice(5)) !== Number(academicYear.slice(0, 4)) + 1 ||
      Number(academicYear.slice(0, 4)) < 1000
    ) {
      return res.status(400).json({
        message: 'Academic year must use consecutive years, for example 2026/2027.',
      });
    }

    if (
      !Number.isInteger(semesters) ||
      semesters < 1 ||
      semesters > 4
    ) {
      return res.status(400).json({
        message: 'Semesters per academic year must be between 1 and 4.',
      });
    }

    if (status !== 'active' && status !== 'holiday') {
      return res.status(400).json({
        message: 'Choose active or holiday semester status.',
      });
    }

    if (!validTimezone(timezone)) {
      return res.status(400).json({
        message: 'Choose a valid timezone.',
      });
    }

    const profile = await AcademicProfile.findOne({ user: userId }).select('_id institutionId country institution');

    if (!profile) {
      return res.status(404).json({
        message: 'Complete your academic profile before saving your calendar.',
      });
    }

    const existingCalendar = await AcademicCalendar.findOne({
      user: userId,
    }).lean();

    const update: Record<string, unknown> = {
      courseDurationYears: years,
      courseDurationMonths: months,
      currentAcademicYear: academicYear,
      semestersPerYear: semesters,
      semesterStatus: status,
      timezone,
    };

    const unset: Record<string, 1> = {};

    if (status === 'active') {
      if (!validSemester(body.currentSemester, semesters)) {
        return res.status(400).json({
          message: 'Enter a valid current semester.',
        });
      }

      update.currentSemester = body.currentSemester;
      unset.lastCompletedSemester = 1;
      unset.nextSemesterStartDate = 1;
      unset.nextSemesterStartDateSource = 1;
      unset.nextSemesterStartCycleKey = 1;
      unset.academicYearStartDate = 1;
      unset.academicYearStartDateSource = 1;
      unset.academicYearStartCycleKey = 1;

      const date = optionalDate(body.currentSemesterEndDate);
      if (date === null) {
        return res.status(400).json({
          message: 'Enter a valid current semester end date.',
        });
      }

      if (date !== undefined) {
        update.currentSemesterEndDate = date;
        update.currentSemesterEndDateSource =
          existingCalendar?.currentSemesterEndDate === date
            ? existingCalendar.currentSemesterEndDateSource || 'student'
            : 'student';
      }

      const effectiveEndDate =
        date ?? existingCalendar?.currentSemesterEndDate;

      if (effectiveEndDate) {
        update.currentSemesterEndCycleKey =
          existingCalendar?.currentSemesterEndDate === effectiveEndDate &&
          existingCalendar?.currentSemesterEndCycleKey ===
            semesterCycleKey(academicYear, body.currentSemester)
            ? existingCalendar.currentSemesterEndCycleKey
            : semesterCycleKey(academicYear, body.currentSemester);
      }
    } else {
      if (!validSemester(body.lastCompletedSemester, semesters)) {
        return res.status(400).json({
          message: 'Enter a valid last completed semester.',
        });
      }

      update.lastCompletedSemester = body.lastCompletedSemester;
      unset.currentSemester = 1;
      unset.currentSemesterEndDate = 1;
      unset.currentSemesterEndDateSource = 1;
      unset.currentSemesterEndCycleKey = 1;

      if (body.lastCompletedSemester < semesters) {
        unset.academicYearStartDate = 1;
        unset.academicYearStartDateSource = 1;
        unset.academicYearStartCycleKey = 1;
        const date = optionalDate(body.nextSemesterStartDate);
        if (date === null) {
          return res.status(400).json({
            message: 'Enter a valid next semester start date.',
          });
        }

        if (date !== undefined) {
          update.nextSemesterStartDate = date;
          update.nextSemesterStartDateSource =
            existingCalendar?.nextSemesterStartDate === date
              ? existingCalendar.nextSemesterStartDateSource || 'student'
              : 'student';
        }

        const effectiveStartDate =
          date ?? existingCalendar?.nextSemesterStartDate;

        if (effectiveStartDate) {
          update.nextSemesterStartCycleKey =
            existingCalendar?.nextSemesterStartDate === effectiveStartDate &&
            existingCalendar?.nextSemesterStartCycleKey ===
              semesterCycleKey(academicYear, body.lastCompletedSemester + 1)
              ? existingCalendar.nextSemesterStartCycleKey
              : semesterCycleKey(academicYear, body.lastCompletedSemester + 1);
        }
      } else {
        unset.nextSemesterStartDate = 1;
        unset.nextSemesterStartDateSource = 1;
        unset.nextSemesterStartCycleKey = 1;

        const date = optionalDate(body.academicYearStartDate);
        if (date === null) {
          return res.status(400).json({
            message: 'Enter a valid next academic year start date.',
          });
        }

        if (date !== undefined) {
          update.academicYearStartDate = date;
          update.academicYearStartDateSource =
            existingCalendar?.academicYearStartDate === date
              ? existingCalendar.academicYearStartDateSource || 'student'
              : 'student';
        }

        const effectiveYearStartDate =
          date ?? existingCalendar?.academicYearStartDate;

        if (effectiveYearStartDate) {
          update.academicYearStartCycleKey =
            existingCalendar?.academicYearStartDate === effectiveYearStartDate &&
            existingCalendar?.academicYearStartCycleKey ===
              nextAcademicYearStartKey(academicYear)
              ? existingCalendar.academicYearStartCycleKey
              : nextAcademicYearStartKey(academicYear);
        }
      }
    }

    const calendar = await AcademicCalendar.findOneAndUpdate(
      { user: userId },
      {
        $set: update,
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
        $setOnInsert: { user: userId },
      },
      {
        new: true,
        upsert: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      }
    );

    const calendarWithSuggestion = await tryBorrowApplicableDate(
      userId,
      profile,
      calendar,
    );

    return res.status(200).json({
      message: 'Academic calendar saved successfully.',
      calendar: calendarWithSuggestion,
    });
  } catch (error) {
    console.error('[AcademicCalendar] Save error:', error);
    return res.status(500).json({
      message: 'Unable to save the academic calendar.',
    });
  }
}
