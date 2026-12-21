// docs/archive/hackathon/planning/api-contract.md 1장 엔티티를 그대로 따른다. 바꾸려면 그 문서부터 고친다.

export type Confidence = 'high' | 'medium' | 'low';
export type DisplayRead = 'ODO' | 'TRIP' | 'RANGE' | 'OTHER' | 'NONE';
export type Level = 'ok' | 'check' | 'mismatch';
export type CheckLevel = 'mismatch' | 'check' | 'info';
export type VehicleKind = 'corporate' | 'personal';
/** ERP vehicle_type(승용·SUV·승합·화물) + 예전 픽스처 값(경차) */
export type VehicleCategory = '승용' | 'SUV' | '승합' | '화물' | '경차';
export type VehicleStatus = 'available' | 'in_use' | 'maintenance';
export type Usage = 'general' | 'commute';
/** @deprecated Usage와 같다. 예전 이름 */
export type ReservationUsage = Usage;
export type PhotoSide = 'start' | 'end';
/** POST /api/photos 의 side. 영수증은 인식 없이 저장만 */
export type UploadSide = PhotoSide | 'receipt';

export interface Employee {
  /** ERP 연결 시 `D{DeptSeq}-{이름}`(erp-api.md 2장, 사번이 없어서) */
  id: string;
  name: string;
  department: string;
  /** 조직도 경로(회사 › 본부 › 팀). 서버가 문자열 또는 배열로 줄 수 있다 */
  departmentPath?: string | string[];
}

export interface Vehicle {
  id: string;
  plateNo: string;
  model: string;
  kind: VehicleKind;
  category: VehicleCategory;
  status: VehicleStatus;
  ownerEmployeeId: string | null;
  lastOdo: number | null;
  lastDestination: string | null;
  /** 출발지를 비웠을 때 채울 곳: 이 차(없으면 회사 전체) 운행에서 가장 많이 쓴 출발지 */
  usualOrigin?: string | null;
  deletedAt: string | null;
  /** 정비 중인 차의 정비 끝 예정일(YYYY-MM-DD). 정비 중이 아니거나 모르면 null */
  maintenanceUntil?: string | null;
  /** v2(09-api 3.2): 이 차의 열린 운행. 없으면 null. 예전 서버는 칸이 없다 */
  openTrip?: OpenTrip | null;
  /** 법인차의 정기검사·의무보험 기한(응답에서만 계산). 문제 없으면 칸이 없다 */
  legalAlert?: VehicleLegalAlert | null;
}

export interface VehicleLegalAlert {
  level: 'overdue' | 'due';
  kind: 'inspection' | 'insurance';
  /** 정기검사 | 의무보험 */
  label: string;
  /** YYYY-MM-DD */
  date: string;
  /** 기한이 지났으면 true */
  expired: boolean;
}

// ───────────────────────── v2 (docs/plan/09-api.md) ─────────────────────────

/** 출발값·도착값의 출처(DR-301·302). route는 이번 범위에서 만들지 않는다 */
export type OdoSource = 'carried' | 'photo' | 'manual' | 'next_start' | 'admin' | 'route';
/** 운행에 반영한 사진 판독 상태. "" = 사진 없음 */
export type TripReading = '' | 'pending' | 'done' | 'failed';
/** 정리 상태(DR-307). 취소한 운행은 "" */
export type OrganizeStatus = '' | 'in_use' | 'pending' | 'done';
export type StartPhotoPolicy = 'always' | 'conditional' | 'minimal';
/** 출발 사진 조건(09-api 3.1). user_opened는 미리 보기에 나오지 않고 운행에만 남는다 */
export type StartConditionCode = 'always' | 'no_history' | 'prev_open' | 'prev_end_missing' | 'hours_passed' | 'unrecorded_reservation' | 'user_opened';
/** 사진 한 장의 판독 상태(NFR-407) */
export type ReadStatus = 'pending' | 'done' | 'failed' | 'cancelled' | 'skipped';

/** 다른 사람의 열린 운행이나 도착값이 빈 앞 운행(start-check의 prevTrip, 차량의 openTrip) */
export interface OpenTrip {
  tripId: string;
  employeeId: string;
  employeeName: string;
  startedAt: string;
  startOdo: number | null;
  returnDate: string;
  returnDatePassed: boolean;
  /** false면 끝났지만 도착값이 빈 운행(prev_end_missing) */
  open: boolean;
}

export interface StartCondition {
  code: StartConditionCode;
  message: string;
}

/** GET /api/vehicles/{id}/start-check */
export interface StartCheck {
  vehicleId: string;
  kind: VehicleKind;
  policy: StartPhotoPolicy;
  conditionalHours: number;
  photoRequired: boolean;
  conditions: StartCondition[];
  carriedOdo: number | null;
  carriedFromTripId: string | null;
  lastEndedAt: string | null;
  prevTrip: OpenTrip | null;
  /** 돌아오는 날 기본값 YYYY-MM-DD */
  returnDate: string;
  reservationId: string | null;
}

/** 다음 출발값이나 담당자가 닫았을 때 */
export interface TripClosure {
  employeeId: string;
  employeeName: string;
  at: string;
  /** 담당자가 적은 사유(admin일 때만) */
  reason?: string;
  /** 닫은 근거가 된 다음 운행(next_start일 때만) */
  tripId?: string;
}

/** 다음 운행이 닫으려 했지만 못 닫음 */
export interface CloseBlock {
  tripId: string;
  code: 'start_smaller' | 'start_not_later';
  startOdo: number;
  startedAt: string;
}

export interface Objection {
  employeeId: string;
  employeeName: string;
  reason: string;
  at: string;
}

export interface ReturnDateChange {
  from: string;
  to: string;
  at: string;
  employeeId: string;
}

export interface TripEdit {
  at: string;
  employeeId: string;
  role: 'driver' | 'admin';
  fields: string[];
}

/** AI가 읽은 값 한 장 */
export interface OdoAi {
  value: number | null;
  confidence: Confidence;
  displayRead: DisplayRead;
  rawText: string;
  /** AI가 누적 주행거리를 읽은 자리 [x0, y0, x1, y1](사진 가로·세로 대비 0~1). 모르면 null·없음 */
  box?: [number, number, number, number] | null;
}

/** POST /api/odometer/extract 응답 */
export interface OdoExtract {
  photoId: string;
  photoHash: string;
  duplicateTripId: string | null;
  takenAt: string | null;
  odoAi: OdoAi;
  retakeReason: string;
  /** 인식 실패(api-contract 9장). 사진은 저장돼 있고 photoId로 운행에 붙이면 MANUAL_ODO로 판정 */
  extractError?: { code: 'AI_FAILED' | 'AI_TIMEOUT' | string; message: string } | null;
  /** v2: wait=false로 올렸거나 판독 상태를 물었을 때(09-api 6.2·6.3) */
  readStatus?: ReadStatus;
}

/**
 * GET /api/photos/{id}/reading, POST /api/odometer/extract(wait=false) 응답.
 * 서버는 끝나기 전 odoAi를 빈 칸({value:null, confidence:""…})으로 주는데, client가 그때는 null로 바꾼다.
 * 읽은 값은 readStatus가 done일 때만 본다.
 */
export interface PhotoReading extends Omit<OdoExtract, 'odoAi' | 'readStatus'> {
  odoAi: OdoAi | null;
  readStatus: ReadStatus;
}

/** POST /api/photos/{id}/reading/cancel 응답. kept = 운행에 붙은 사진이라 멈추지 않음 */
export interface ReadingCancelResult {
  photoId: string;
  readStatus: ReadStatus;
  kept: boolean;
}

/** GET /api/config/reading (NFR-407 ④). 화면은 숫자를 코드에 박지 않고 이 값을 쓴다 */
export interface ReadingConfig {
  slowMs: number;
  manualMs: number;
  giveUpMs: number;
  requestTimeoutMs: number;
  serverTimeoutMs: number;
  pollMs: number;
}

export interface TripCheck {
  code: string;
  level: CheckLevel;
  reason: string;
}

export interface Fuel {
  /** 주유한 시각(ISO, KST). 모르면 null·없음 */
  at?: string | null;
  liters: number | null;
  amount: number | null;
  card: 'corporate' | 'personal';
  receiptUrl: string | null;
  /** 주유 영수증 사진(POST /api/photos side=receipt). 서버 추가 예정 필드 */
  receiptPhotoId?: string | null;
  /** 영수증에서 AI가 처음 읽은 값(운전자가 고치기 전). 정확도 측정용 */
  aiLiters?: number | null;
  aiAmount?: number | null;
}

/** 운행 상태(api-contract 13:10 결정 8). 서버가 아직 안 보내면 endedAt으로 계산(tripStatus) */
export type TripStatus = 'in_use' | 'completed' | 'cancelled';

export interface Trip {
  id: string;
  status?: TripStatus;
  vehicleId: string;
  kind: VehicleKind;
  plateNo: string;
  model: string;
  employeeId: string;
  employeeName: string;
  department: string;
  projectCode: string;
  /** ERP 프로젝트 이름(개인경비 엑셀 Q열). 예전 데이터는 없을 수 있다 */
  projectName?: string;
  origin: string;
  destination: string;
  originLat: number | null;
  originLng: number | null;
  destinationLat: number | null;
  destinationLng: number | null;
  /** 개인차량 구간 기록 운행의 편도 도로 거리(km). 구간에 저장된 도로 거리가 없으면 null */
  routeKm?: number | null;
  /**
   * 개인차량 구간 거리 운행(FR-132, route-contract). 있으면 startOdo·endOdo는 null, 출처는 "route",
   * distanceKm = 편도 × (왕복 ? 2 : 1). 계기판 값이 없는 운행이다
   */
  route?: TripRoute | null;
  startedAt: string;
  endedAt: string | null;
  startPhotoUrl: string | null;
  endPhotoUrl: string | null;
  startPhotoHash: string | null;
  endPhotoHash: string | null;
  startPhotoTakenAt: string | null;
  endPhotoTakenAt: string | null;
  /** v2: 사진만으로 출발했고 판독이 끝나지 않았거나 실패하면 null(09-api 2장) */
  startOdo: number | null;
  endOdo: number | null;
  distanceKm: number | null;
  odoAi: { start: OdoAi | null; end: OdoAi | null };
  userEdited: boolean;
  manualReason: string;
  usage: Usage;
  fuel: Fuel | null;
  waypoint: string;
  docNo: string;
  accountTitle: string;
  tripType: string;
  clientName: string;
  tollCost: number;
  parkingCost: number;
  dailyAllowance: number;
  holidayPay: number;
  etcCost: number;
  checks: TripCheck[];
  level: Level;
  reviewStatus: 'unconfirmed' | 'confirmed';
  confirmedBy: string | null;
  confirmedAt: string | null;
  reservationId: string | null;
  endPhotoMissingReason?: string;
  expenseAccount?: string;
  memo?: string;
  /** 방문 목적(도착 2단계·미입력 기록). 옛 데이터는 없고 memo를 대신 보여 준다 */
  purpose?: string;
  cancelReason?: string;
  startEntryMs?: number | null;
  endEntryMs?: number | null;

  // ── v2 필드(09-api 2장). 서버는 늘 보내지만 예전 데이터·가짜 데이터에는 없을 수 있어 선택으로 둔다.
  //    읽을 때는 v2.ts의 startSource·endSource·stopList·fuelList·policyOf를 쓰면 빈 칸을 서버와 같은 뜻으로 채운다.
  startOdoSource?: OdoSource | '';
  /** 이어받은 출발값을 고쳤을 때 처음 값(V2-40) */
  startOdoCarried?: number | null;
  /** 도착 전이면 "" */
  endOdoSource?: OdoSource | '';
  startReading?: TripReading;
  endReading?: TripReading;
  closedBy?: TripClosure | null;
  closeBlock?: CloseBlock | null;
  objection?: Objection | null;
  supplementedAt?: string | null;
  /** 다음 출발값으로 닫혔고 아직 보완 안 함(V2-05) */
  needsSupplement?: boolean;
  /** 들른 곳(도착지 제외), 열 곳까지 */
  stops?: string[];
  fuels?: Fuel[];
  /** 돌아오는 날 YYYY-MM-DD */
  returnDate?: string;
  returnDateHistory?: ReturnDateChange[];
  organizeStatus?: OrganizeStatus;
  organizedAt?: string | null;
  /** 평소 주행거리 중앙값(km, 17-final-scope.md 3.3). 최근 180일 3건 미만이면 없음 */
  usualDistanceKm?: number | null;
  /** 도착지가 비어 있고 예약에서 시작한 운행일 때 예약 목적지 기본값 */
  suggestedDestination?: string;
  startPhotoPolicy?: StartPhotoPolicy | '';
  startPhotoConditions?: StartConditionCode[];
  conditionalHours?: number;
  edits?: TripEdit[];

  // ── 관리자 운행 목록·상세 추가 필드 ──
  /** 가장 무거운 이유의 낱말(13-display-rules 4.10). 없으면 "" */
  reasonWord?: string;
  /** 나머지 이유 수(0 이상) */
  reasonMore?: number;
  /** 상세에만. 직전 운행 도착 정보 또는 null */
  prevEnd?: { odo: number; endedAt: string; employeeName: string } | null;
}

export interface TripStartInput {
  vehicleId: string;
  employeeId: string;
  reservationId: string | null;
  /**
   * v2(09-api 4.1): 세 가지 출발.
   * 사진(startPhotoId, 값은 선택) / 값 + manualReason / 아무것도 없음(이어받기, 법인차량만)
   */
  startOdo?: number | null;
  startPhotoId: string | null;
  manualReason: string;
  origin: string;
  originLat: number | null;
  originLng: number | null;
  projectCode: string;
  projectName: string;
  usage: Usage;
  /** 사용자가 고친 출발 일시. 안 고쳤으면 저장 순간 시각(서버 추가 예정) */
  startedAt?: string;
  /** 돌아오는 날 YYYY-MM-DD. 생략하면 예약 끝 날짜, 없으면 출발한 날 */
  returnDate?: string;
  /** 화면을 연 뒤 저장까지 걸린 시간(ms, DR-305) */
  startEntryMs?: number;
}

export interface TripEndInput {
  /** v2: endPhotoId가 있으면 생략할 수 있다(사진만으로 도착, FR-106) */
  endOdo?: number | null;
  endPhotoId: string | null;
  destination: string;
  destinationLat: number | null;
  destinationLng: number | null;
  fuel: Fuel | null;
  waypoint: string;
  docNo: string;
  accountTitle: string;
  tripType: string;
  clientName: string;
  tollCost: number;
  parkingCost: number;
  dailyAllowance: number;
  holidayPay: number;
  etcCost: number;
  /** 도착 사진 없이 입력한 사유(서버 추가 예정 필드) */
  endPhotoMissingReason: string;
  /** 사용자가 고친 도착 일시(서버 추가 예정). 출발보다 늦어야 함(VAL-02) */
  endedAt?: string;
  /** 적요(개인경비 엑셀 R열) */
  memo?: string;
  /** 개인차 경비 계정, 예: "(판)여비교통비"(erp-api.md 2장). 법인차는 '' */
  expenseAccount: string;
  /** v2: 출발값 바로잡기(FR-105, 09-api 4.3) */
  startOdo?: number;
  /** v2: 들른 곳 전체(보내면 waypoint는 무시). 열 곳 넘으면 400 STOPS_LIMIT */
  stops?: string[];
  /** v2: 주유 건 전체(보내면 fuel은 무시) */
  fuels?: Fuel[];
  /** v2: 보내면 운행 주인인지 본다(403 NOT_OWNER) */
  employeeId?: string;
  endEntryMs?: number;
  /** 도착 2단계에서 고친 값(보낸 칸만 바뀐다) */
  origin?: string;
  usage?: Usage;
  purpose?: string;
  projectCode?: string;
  projectName?: string;
}

export interface TripListQuery {
  month?: string;
  kind?: VehicleKind;
  vehicleId?: string;
  employeeId?: string;
  from?: string;
  to?: string;
  level?: Level;
  reviewStatus?: 'unconfirmed' | 'confirmed';
  status?: 'open';
  /** 정리 상태 필터 */
  organizeStatus?: Exclude<OrganizeStatus, ''>;
}

export type ReservationStatus = 'active' | 'in_use' | 'returned' | 'cancelled' | 'cancelled_by_admin';

export interface Reservation {
  id: string;
  vehicleId: string;
  plateNo: string;
  model: string;
  employeeId: string;
  employeeName: string;
  department: string;
  startAt: string;
  endAt: string;
  destination: string;
  usage: Usage;
  projectCode: string;
  projectName?: string;
  /** 방문 목적(예약할 때 적음). 도착 기록의 방문 목적 기본값. 예전 서버는 칸이 없다 */
  purpose?: string;
  status: ReservationStatus;
  tripId: string | null;
  cancelReason: string | null;
  updatedAt: string;
}

export interface ReservationListQuery {
  vehicleId?: string;
  employeeId?: string;
  from?: string;
  to?: string;
  status?: ReservationStatus;
}

export interface AdminSettings {
  fuelRatePerKm: number;
  /** v2: longTripDailyKm과 같은 값(어느 쪽으로 보내도 둘 다 바뀜) */
  longTripKm: number;
  /** v2(09-api 7장). 예전 서버는 칸이 없을 수 있어 선택으로 둔다. 읽을 때는 settingsWithDefaults()를 쓴다 */
  startPhotoPolicy?: StartPhotoPolicy;
  /** 1~72, 기본 12 */
  conditionalHours?: number;
  /** 100~2000, 기본 700(수기 기록부 재생 결과로 정함) */
  longTripDailyKm?: number;
  /** 1~30, 기본 3 */
  organizeDays?: number;
}

export interface TripPatchInput {
  startOdo?: number | null;
  endOdo?: number | null;
  startedAt?: string;
  endedAt?: string;
}

/** PATCH /api/trips/{id} (운전자, 09-api 4.5). 보낸 칸만 바뀐다 */
export interface TripDriverPatch {
  employeeId: string;
  startedAt?: string;
  endedAt?: string;
  stops?: string[];
  fuels?: Fuel[];
  returnDate?: string;
}

/** POST /api/trips (다녀온 기록, 09-api 4.4). 출발·도착을 합친 모양 */
export type QuickTripInput = Omit<TripStartInput, 'startOdo'> &
  Omit<TripEndInput, 'startOdo' | 'employeeId'> & {
    /** 없으면 이어받기. 열린 운행이나 조건에 걸리면 409 START_ODO_REQUIRED */
    startOdo?: number | null;
  };

/** GET /api/trips/organize 의 pending 한 건 */
export interface OrganizeTrip extends Trip {
  /** 예약 목적지, 없으면 내 직전 운행 도착지, 없으면 "" */
  suggestedDestination: string;
}

export interface OrganizeList {
  pending: OrganizeTrip[];
  supplement: Trip[];
  /** pending 수(V2-22, V2-57) */
  count: number;
  /** V2-58의 날짜. 없으면 null */
  oldestEndedAt: string | null;
}

/** POST /api/trips/organize 의 한 항목. 보낸 칸만 바뀐다 */
export interface OrganizeItem {
  tripId: string;
  startOdo?: number;
  endOdo?: number;
  startedAt?: string;
  endedAt?: string;
  destination?: string;
  stops?: string[];
  fuels?: Fuel[];
  origin?: string;
  usage?: Usage;
  purpose?: string;
  projectCode?: string;
  projectName?: string;
  /** 담당자 요청 한 건 채우기에서 다시 올린 계기판 사진(POST /api/odometer/extract의 photoId) */
  startPhotoId?: string;
  endPhotoId?: string;
  /** 담당자 요청에 남기는 한 줄 답(선택). 고친 칸도 답도 없으면 400 NOTHING_CHANGED */
  reply?: string;
}

export interface ItemError {
  code: string;
  message: string;
  field?: string | null;
}

export interface OrganizeResult {
  tripId: string;
  ok: boolean;
  trip?: Trip;
  error?: ItemError;
}

/** 늘 200. failed ≥ 1이면 V2-44 */
export interface OrganizeSaveResponse {
  saved: number;
  failed: number;
  results: OrganizeResult[];
}

/** POST /api/trips/{id}/supplement (FR-112, FR-115). 도착값은 바꿀 수 없다 */
export interface SupplementInput {
  employeeId: string;
  destination: string;
  startedAt?: string;
  endedAt?: string;
  objection?: string;
}

/** POST /api/admin/trips/{id}/close (FR-113) */
export interface AdminCloseInput {
  employeeId: string;
  endOdo: number;
  reason: string;
  startOdo?: number;
  endedAt?: string;
}

export interface VehicleInput {
  plateNo: string;
  model: string;
  kind: VehicleKind;
  category: VehicleCategory;
  lastOdo: number | null;
  status: VehicleStatus;
  ownerEmployeeId: string | null;
  /** 정비 끝 예정일(YYYY-MM-DD). 빼면 저장된 값 유지, ""면 지움 */
  maintenanceUntil?: string | null;
}

export interface ReservationInput {
  vehicleId: string;
  employeeId: string;
  startAt: string;
  endAt: string;
  usage: Usage;
  destination: string;
  projectCode: string;
  projectName?: string;
  /** 방문 목적 */
  purpose?: string;
}

export interface ReservationConflict {
  reservation: Reservation;
  suggestedStartAt: string | null;
  suggestedEndAt: string | null;
}

export interface AvailabilityResult {
  vehicleId: string;
  from: string;
  to: string;
  available: boolean;
  reservations: Reservation[];
  conflict: ReservationConflict | null;
}

/** ERP 프로젝트(검색 결과). 서버 응답 모양이 무엇이든 client.ts가 이 모양으로 맞춘다 */
export interface ProjectOption {
  /** PJTNo */
  code: string;
  /** PJTName */
  name: string;
  /** 계획 기간 YYYY-MM-DD(없으면 null) */
  startDate?: string | null;
  endDate?: string | null;
  /** ISComplete === "1" */
  complete?: boolean;
}

/** GET /api/expense-categories */
export interface ExpenseCategory {
  account: string;
  subAccounts: string[];
}

/** ERP 연결 상태(erp-api.md 3장) */
export interface ErpStatus {
  source: 'erp' | 'cache' | 'fixture';
  syncedAt: string | null;
}

export interface ExportQuery {
  form: 'logbook' | 'personal';
  from?: string;
  to?: string;
  vehicleId?: string;
  confirmedOnly?: boolean;
}

/** POST /api/vehicles/personal: 운전자가 직접 등록하는 내 차 */
export interface PersonalVehicleInput {
  employeeId: string;
  plateNo: string;
  model: string;
}

/** POST /api/photos 응답 */
export interface PhotoUpload {
  photoId: string;
  url: string | null;
  takenAt: string | null;
}

/** POST /api/photos side=receipt read=1 의 receipt (api-contract 8-4). 계산·판정은 서버 코드가 한다 */
export interface ReceiptRead {
  isFuelReceipt: boolean;
  cancelOnly: boolean;
  fuelLiters: number | null;
  fuelAmount: number | null;
  unitPrice: number | null;
  finalPaid: number | null;
  excluded: { name: string; amount: number | null }[];
  flags: { liters?: 'unreadable' | 'check'; amount?: 'unreadable' | 'check' };
}

export interface ReceiptUpload extends PhotoUpload {
  receipt?: ReceiptRead;
  receiptError?: { code: 'AI_FAILED' | 'AI_TIMEOUT'; message: string };
}

// ── 개인차량 구간 거리(FR-131~134, POL-206, route-contract) ──

/** 운행에 남는 구간(Trip.route) */
export interface TripRoute {
  /** 구간 목록에서 고른 구간. 목록 없이 만들었으면 null */
  routeId: string | null;
  oneWayKm: number;
  roundTrip: boolean;
}

/** 내 구간 한 줄. GET /api/employees/{employeeId}/routes → { routes } (최근에 쓴 순) */
export interface PersonalRoute {
  id: string;
  from: string;
  to: string;
  /** 편도 거리(km). 1 이상 1000 이하 */
  oneWayKm: number;
  /** 서버가 조회한 편도 도로 거리. 못 구하면 null(그때 roadChecked=false) */
  roadKm: number | null;
  roadChecked: boolean;
  /** |oneWayKm − roadKm| > roadKm×0.2 + 2 (POL-206) */
  farFromRoad: boolean;
  lastUsedAt: string | null;
}

/** POST /api/employees/{employeeId}/routes. 같은 from·to가 있으면 그 구간의 편도 거리를 바꾼다(200) */
export interface RouteInput {
  from: string;
  to: string;
  oneWayKm: number;
  /** 좌표 네 칸을 모두 보낼 때만 서버가 도로 거리를 찾는다(09-api 16.1). 화면은 보내지 않는다 */
  fromLat?: number;
  fromLng?: number;
  toLat?: number;
  toLng?: number;
}

/**
 * POST /api/trips 에 route를 넣은 모양(FR-132). 개인차량만(아니면 400 ROUTE_PERSONAL_ONLY).
 * 누적 주행거리·사진·사유 칸은 보내지 않는다(함께 오면 400 ROUTE_NO_ODO). 경비 칸은 다녀온 기록과 같은 이름.
 * 하루에 한 번씩 부른다(날마다 다른 요청 ID).
 */
export interface RouteTripInput {
  employeeId: string;
  vehicleId: string;
  route: { routeId?: string | null; from: string; to: string; oneWayKm: number; roundTrip: boolean };
  startedAt: string;
  endedAt: string;
  usage?: Usage;
  projectCode: string;
  projectName: string;
  clientName: string;
  tripType: string;
  accountTitle: string;
  expenseAccount: string;
  memo?: string;
  tollCost: number;
  parkingCost: number;
  dailyAllowance: number;
  holidayPay: number;
  etcCost: number;
}

// ── 관리자 업무 API (docs/plan/17-final-scope.md 2장) ──

/** GET /api/admin/who-drove 응답의 운행 한 줄 */
export interface WhoDroveTrip {
  tripId: string;
  vehicleId?: string;
  plateNo?: string;
  model?: string;
  employeeName: string;
  department: string;
  startAt: string;
  endAt: string | null;
  origin: string;
  destination: string;
  status: TripStatus;
  match: 'covering' | 'nearest' | 'before' | 'after';
}

/** GET /api/admin/who-drove 응답의 예약 한 줄 */
export interface WhoDroveReservation {
  id: string;
  vehicleId?: string;
  plateNo?: string;
  model?: string;
  employeeName: string;
  department: string;
  startAt: string;
  endAt: string;
  destination: string;
  status: ReservationStatus;
}

/** GET /api/admin/who-drove */
export interface WhoDroveResult {
  at: string;
  vehicle: { id?: string; plateNo: string; model: string } | null;
  trips: WhoDroveTrip[];
  reservations: WhoDroveReservation[];
  /** 차 한 대를 골랐고 그 시각을 덮는 운행이 없을 때: 바로 앞·뒤 운행(시간 제한 없음) */
  before?: WhoDroveTrip | null;
  after?: WhoDroveTrip | null;
}

/** 기록 요청 사유 종류 */
export type RecordRequestKind =
  | 'arrival_missing'
  | 'destination_empty'
  | 'supplement'
  | 'organize_overdue'
  | 'mismatch'
  /** 출발 전 예약 확인(배차 현황 미출발 [확인 요청]). tripId 대신 reservationId */
  | 'reservation_check'
  /** 기록 없는 구간 운행을 기록해 달라는 요청. tripId 없이 vehicleId·afterTripId·beforeTripId */
  | 'gap_fill';

/** 요청 한 건의 진행: 요청함 → 답함(글만) / 수정함(기록을 고침) */
export type RecordRequestState = 'requested' | 'replied' | 'fixed';

export interface RecordRequestItem {
  tripId: string;
  reservationId?: string;
  kind: RecordRequestKind;
  label: string;
  /** 서버가 이 항목이 해결됐다고 본 것(요청 전체가 닫히기 전) */
  resolved?: boolean;
  /** gap_fill: 차, 구간 앞뒤 운행, 구간 시각(앞 운행 도착 ~ 뒤 운행 출발), 양 끝 계기판 값 */
  vehicleId?: string;
  afterTripId?: string;
  beforeTripId?: string;
  from?: string;
  to?: string;
  fromOdo?: number;
  toOdo?: number;
  /** 직원이 담당자에게 남긴 한 줄 답, 답한 시각, 답하며 고친 칸 */
  reply?: string;
  repliedAt?: string | null;
  fixed?: string[];
  state?: RecordRequestState;
}

export interface RecordRequest {
  id: string;
  employeeId: string;
  employeeName: string;
  department?: string;
  tripIds: string[];
  items: RecordRequestItem[];
  note?: string;
  createdAt: string;
  resolvedAt?: string | null;
}

export interface RecordRequestCreateInput {
  tripIds?: string[];
  note?: string;
  /** 기록 없는 구간 입력 요청: 구간과 요청 받을 사람(employeeId) */
  gap?: { vehicleId: string; afterTripId: string; beforeTripId: string };
  employeeId?: string;
}

export interface RecordRequestListResponse {
  requests: RecordRequest[];
}

/** GET /api/admin/overview?month=YYYY-MM */
export interface OverviewOverdueReturn {
  reservationId: string;
  tripId?: string | null;
  plate: string;
  model: string;
  employeeName: string;
  department: string;
  endAt: string;
  minutesLate: number;
}

export interface OverviewOutNow {
  tripId: string;
  plate: string;
  model: string;
  employeeName: string;
  department: string;
  startAt: string;
  destination: string;
  returnDue: string | null;
  overdue?: boolean;
}

export interface OverviewVehicleRow {
  vehicleId: string;
  plate: string;
  model: string;
  trips: number;
  km: number;
  waiting: number;
  gaps: number;
}

export interface OverviewPersonRow {
  employeeId: string;
  name: string;
  department: string;
  trips: number;
  km: number;
  waiting: number;
  requestTargets: number;
}

export interface AdminOverview {
  month: string;
  basis?: string;
  trips: {
    total: number;
    done: number;
    inProgress: number;
    cancelled: number;
  };
  review: {
    waiting: number;
    mismatch: number;
    check: number;
  };
  requestTargets: {
    count: number;
    people: number;
    byKind: Partial<Record<RecordRequestKind, number>>;
  };
  gaps: {
    count: number;
    km: number;
  };
  overdueReturns: OverviewOverdueReturn[];
  outNow: OverviewOutNow[];
  vehicles: OverviewVehicleRow[];
  people: OverviewPersonRow[];
}

// ── 배차 현황, 차량별 보기 (docs/plan/17-final-scope.md 2장) ──

export type DispatchBarState =
  | 'scheduled'
  | 'in_use'
  | 'returned'
  | 'returned_untidy'
  | 'late'
  | 'not_started';

export interface DispatchBar {
  id: string;
  tripId: string | null;
  reservationId: string | null;
  state: DispatchBarState;
  startAt: string;
  endAt: string | null;
  plannedEndAt: string | null;
  employeeId: string;
  employeeName: string;
  department: string;
  destination: string;
  overlap: boolean;
}

export interface DispatchGap {
  afterTripId: string;
  beforeTripId: string;
  km: number;
  at: string;
}

export type DispatchStatusKind =
  | 'late'
  | 'not_started'
  | 'no_arrival'
  | 'in_use'
  | 'returned'
  | 'returned_untidy'
  | 'maintenance'
  | 'last_return'
  | 'none';

export interface DispatchVehicleStatus {
  kind: DispatchStatusKind;
  at: string | null;
  employeeName?: string;
  lateMinutes?: number;
  tripId?: string | null;
  reservationId?: string | null;
  next?: { startAt: string; employeeName: string } | null;
  requestedAt?: string | null;
}

export interface DispatchLegalAlert {
  level: 'overdue' | 'due';
  label: string;
  date: string;
}

export interface DispatchVehicleRow {
  vehicleId: string;
  model: string;
  plateNo: string;
  legalAlert: DispatchLegalAlert | null;
  maintenance: boolean;
  bars: DispatchBar[];
  gaps: DispatchGap[];
  status: DispatchVehicleStatus;
}

export interface DispatchTodo {
  kind: 'late' | 'not_started' | 'no_arrival';
  at: string;
  lateMinutes?: number;
  vehicleId: string;
  model: string;
  plateNo: string;
  employeeId: string;
  employeeName: string;
  department: string;
  place: string;
  tripId: string | null;
  reservationId: string | null;
  requestedAt: string | null;
}

export interface AdminDispatch {
  date: string;
  now: string;
  summary: {
    late: number;
    notStarted: number;
    inUse: number;
    scheduled: number;
    returned: number;
  };
  vehicles: DispatchVehicleRow[];
  todos: DispatchTodo[];
}

export type LedgerVehicleState = 'empty' | 'todo' | 'done';

export interface LedgerRemaining {
  waiting: number;
  mismatch: number;
  gaps: number;
  missing: number;
  inUse: number;
}

export interface LedgerVehicleItem {
  vehicleId: string;
  model: string;
  plateNo: string;
  tripCount: number;
  confirmed?: number;
  waiting: number;
  gaps: number;
  state: LedgerVehicleState;
}

export interface LedgerListResponse {
  month: string;
  doneCount: number;
  totalCount: number;
  vehicles: LedgerVehicleItem[];
}

export interface LedgerTripItem {
  id: string;
  startedAt: string;
  endedAt: string | null;
  status: TripStatus;
  employeeName: string;
  department: string;
  origin: string;
  destination: string;
  usage: Usage;
  prevEndOdo?: number | null;
  startOdo: number | null;
  endOdo: number | null;
  distanceKm: number | null;
  usualDistanceKm?: number | null;
  verdict: Level;
  reasonWord: string;
  reasonMore: number;
  reviewStatus: 'unconfirmed' | 'confirmed';
}

export interface LedgerGapAck {
  reason: string;
  byName: string;
  at: string;
}

export interface LedgerRowTrip {
  type: 'trip';
  trip: LedgerTripItem;
}

export interface LedgerRowGap {
  type: 'gap';
  afterTripId: string;
  beforeTripId: string;
  fromOdo: number;
  toOdo: number;
  km: number;
  reservation: {
    id: string;
    employeeId: string;
    employeeName: string;
    department: string;
  } | null;
  requestedAt: string | null;
  ack: LedgerGapAck | null;
  /** 차, 구간 시각(from = 앞 운행 도착, to = 뒤 운행 출발). 예전 서버는 없다 */
  vehicleId?: string;
  from?: string;
  to?: string;
  /** 그 구간을 탔을 수 있는 사람: 구간에 예약한 사람, 앞 운전자, 뒤 운전자 순 */
  candidates?: GapCandidate[];
  /** 기본 선택: 구간의 예약자, 없으면 앞 운전자 */
  defaultEmployeeId?: string;
  /** 이 구간의 가장 최근 입력 요청 */
  request?: GapRequestView | null;
}

export interface GapCandidate {
  employeeId: string;
  employeeName: string;
  department: string;
  role: 'reservation' | 'prev' | 'next';
  /** 예약 시작 · 앞 운행 도착 · 뒤 운행 출발 */
  at: string;
}

export interface GapRequestView {
  id: string;
  at: string;
  employeeId: string;
  employeeName: string;
  state: RecordRequestState;
  open: boolean;
  reply?: string;
  repliedAt?: string | null;
}

export type LedgerRow = LedgerRowTrip | LedgerRowGap;

export interface VehicleLedger {
  vehicleId: string;
  model: string;
  plateNo: string;
  month: string;
  state: LedgerVehicleState;
  remaining: LedgerRemaining;
  summary: {
    doneTrips: number;
    km: number;
    confirmed: number;
    gapCount: number;
    gapKm: number;
    lastOdo: number | null;
  };
  rows: LedgerRow[];
}

export interface LedgerGapAckInput {
  month: string;
  afterTripId: string;
  beforeTripId: string;
  reason?: string;
  employeeId?: string;
}
