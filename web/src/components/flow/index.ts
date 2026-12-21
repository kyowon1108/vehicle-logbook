// v2 공용 부품. 사용법은 docs/plan/10-web-notes.md
export { useOdoReading, type OdoReading, type UseOdoReadingOptions } from './useOdoReading';
export { OdoField, baselineLine, odoDigits, odoNumber, odoText, type OdoFieldProps } from './OdoField';
export { Calendar, DateSheet, dayLabel, dayShort, todayKst, type CalendarProps, type DateSheetProps } from './Calendar';
export {
  OrganizeMark,
  ReadingInline,
  SourceBadge,
  TripPeriod,
  calendarDays,
  isMultiDay,
  periodText,
  readingStateOf,
  sourceText,
  tidyRowText,
  tripSources,
  DotList,
} from './marks';
export { OdoPhoto } from '../OdoPhoto';
