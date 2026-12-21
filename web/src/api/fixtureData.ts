// fixtures/*.json(연서, 서버와 같은 기준 데이터)을 그대로 옮긴 사본. 직접 고치지 말고 다시 만든다.
// 다시 만들기: python3 web/src/api/genFixtureData.py  (저장소 루트에서)
// web/ 밖 파일을 Vite가 바로 import하지 못하고 tsconfig에 resolveJsonModule이 없어서 TS로 옮겼다.
/* eslint-disable */

export const employeesJson = [
 {
  "id": "E01",
  "name": "한서진",
  "department": "영업1팀"
 },
 {
  "id": "E02",
  "name": "김지호",
  "department": "영업2팀"
 },
 {
  "id": "E03",
  "name": "이수아",
  "department": "기술지원팀"
 },
 {
  "id": "E04",
  "name": "최도윤",
  "department": "품질팀"
 },
 {
  "id": "E05",
  "name": "정하린",
  "department": "연구개발팀"
 },
 {
  "id": "E06",
  "name": "박민재",
  "department": "P&C팀"
 }
];

export const vehiclesJson = [
 {
  "id": "V01",
  "plateNo": "12가3456",
  "model": "K5",
  "kind": "corporate",
  "category": "승용",
  "ownerEmployeeId": null,
  "lastOdo": 25143,
  "deletedAt": null
 },
 {
  "id": "V02",
  "plateNo": "34나5678",
  "model": "카니발",
  "kind": "corporate",
  "category": "승합",
  "ownerEmployeeId": null,
  "lastOdo": 40108,
  "deletedAt": null
 },
 {
  "id": "V03",
  "plateNo": "56다7890",
  "model": "아이오닉 5",
  "kind": "corporate",
  "category": "SUV",
  "ownerEmployeeId": null,
  "lastOdo": 15260,
  "deletedAt": null
 },
 {
  "id": "V04",
  "plateNo": "78라9012",
  "model": "쏘나타",
  "kind": "corporate",
  "category": "승용",
  "ownerEmployeeId": null,
  "lastOdo": 8105,
  "deletedAt": null
 },
 {
  "id": "V05",
  "plateNo": "90마1234",
  "model": "아반떼",
  "kind": "personal",
  "category": "승용",
  "ownerEmployeeId": "E01",
  "lastOdo": 25256,
  "deletedAt": null
 },
 {
  "id": "V06",
  "plateNo": "11바2345",
  "model": "셀토스",
  "kind": "personal",
  "category": "SUV",
  "ownerEmployeeId": "E03",
  "lastOdo": 6435,
  "deletedAt": null
 }
];

export const tripsJson = [
 {
  "id": "T01",
  "vehicleId": "V01",
  "kind": "corporate",
  "employeeId": "E01",
  "employeeName": "한서진",
  "department": "영업1팀",
  "projectCode": "P02",
  "origin": "용인 본사",
  "destination": "평택 사업장",
  "startedAt": "2026-12-18T08:30:00+09:00",
  "endedAt": "2026-12-18T10:30:00+09:00",
  "startPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjI1LDAwMCBrbTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjIwMiIgZm9udC1zaXplPSIxNiIgZmlsbD0iI2IxYzFkMSI+REVNTyAvIFQwMSAvIFNUQVJUPC90ZXh0PjwvZz48L3N2Zz4=",
  "endPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjI1LDA1OCBrbTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjIwMiIgZm9udC1zaXplPSIxNiIgZmlsbD0iI2IxYzFkMSI+REVNTyAvIFQwMSAvIEVORDwvdGV4dD48L2c+PC9zdmc+",
  "startPhotoHash": "1ce8718e4326ed968132a75264cd3dbc15a7a62e2a00740b778fae39ca2b9002",
  "endPhotoHash": "db60812d006304cde501d1c21b6dacbb7ae0be306fc48dcf69ad9a5ab613360d",
  "startOdo": 25000,
  "endOdo": 25058,
  "odoAi": {
   "start": {
    "value": 25000,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 25000 km"
   },
   "end": {
    "value": 25058,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 25058 km"
   }
  },
  "userEdited": false,
  "distanceKm": 58,
  "usage": "general",
  "fuel": {
   "liters": 32.5,
   "amount": 55250,
   "card": "corporate",
   "receiptUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5GVUVMPC90ZXh0Pjx0ZXh0IHg9IjI0MCIgeT0iMTQyIiBmb250LXNpemU9IjU0IiBmaWxsPSIjZmZmIj41NTI1MCBLUlc8L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIyMDIiIGZvbnQtc2l6ZT0iMTYiIGZpbGw9IiNiMWMxZDEiPjMyLjUgTCAvIERFTU88L3RleHQ+PC9nPjwvc3ZnPg=="
  },
  "waypoint": "",
  "docNo": "",
  "accountTitle": "",
  "tripType": "",
  "clientName": "",
  "tollCost": 0,
  "parkingCost": 0,
  "dailyAllowance": 0,
  "holidayPay": 0,
  "etcCost": 0,
  "startPhotoTakenAt": null,
  "endPhotoTakenAt": null,
  "checks": [],
  "level": "ok",
  "reviewStatus": "confirmed",
  "confirmedBy": "E06",
  "confirmedAt": "2026-12-18T11:00:00+09:00"
 },
 {
  "id": "T02",
  "vehicleId": "V01",
  "kind": "corporate",
  "employeeId": "E03",
  "employeeName": "이수아",
  "department": "기술지원팀",
  "projectCode": "P02",
  "origin": "평택 사업장",
  "destination": "용인 본사",
  "startedAt": "2026-12-18T14:00:00+09:00",
  "endedAt": "2026-12-18T15:15:00+09:00",
  "startPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjI1LDEwMSBrbTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjIwMiIgZm9udC1zaXplPSIxNiIgZmlsbD0iI2IxYzFkMSI+REVNTyAvIFQwMiAvIFNUQVJUPC90ZXh0PjwvZz48L3N2Zz4=",
  "endPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjI1LDE0MyBrbTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjIwMiIgZm9udC1zaXplPSIxNiIgZmlsbD0iI2IxYzFkMSI+REVNTyAvIFQwMiAvIEVORDwvdGV4dD48L2c+PC9zdmc+",
  "startPhotoHash": "8306fdbd207059d37458daef1fda534887c0f8206d27403b5a2194983e897fd9",
  "endPhotoHash": "6446dddef45c98bdfd06c72ac2f3649b4262797c5bb7b40aad47d006ea2dcf1a",
  "startOdo": 25101,
  "endOdo": 25143,
  "odoAi": {
   "start": {
    "value": 25101,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 25101 km"
   },
   "end": {
    "value": 25143,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 25143 km"
   }
  },
  "userEdited": false,
  "distanceKm": 42,
  "usage": "general",
  "fuel": null,
  "waypoint": "",
  "docNo": "",
  "accountTitle": "",
  "tripType": "",
  "clientName": "",
  "tollCost": 0,
  "parkingCost": 0,
  "dailyAllowance": 0,
  "holidayPay": 0,
  "etcCost": 0,
  "startPhotoTakenAt": null,
  "endPhotoTakenAt": null,
  "checks": [
   {
    "code": "ODO_GAP",
    "level": "check",
    "reason": "직전 도착 25,058km와 이번 출발 25,101km 사이에 43km 차이가 있습니다."
   }
  ],
  "level": "check",
  "reviewStatus": "unconfirmed",
  "confirmedBy": null,
  "confirmedAt": null
 },
 {
  "id": "T03",
  "vehicleId": "V02",
  "kind": "corporate",
  "employeeId": "E02",
  "employeeName": "김지호",
  "department": "영업2팀",
  "projectCode": "P03",
  "origin": "용인 본사",
  "destination": "판교 연구소",
  "startedAt": "2026-12-18T09:15:00+09:00",
  "endedAt": "2026-12-18T10:10:00+09:00",
  "startPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjQwLDAyMCBrbTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjIwMiIgZm9udC1zaXplPSIxNiIgZmlsbD0iI2IxYzFkMSI+REVNTyAvIFQwMyAvIFNUQVJUPC90ZXh0PjwvZz48L3N2Zz4=",
  "endPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjQwLDA2NCBrbTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjIwMiIgZm9udC1zaXplPSIxNiIgZmlsbD0iI2IxYzFkMSI+REVNTyAvIFQwMyAvIEVORDwvdGV4dD48L2c+PC9zdmc+",
  "startPhotoHash": "59d2600b7ae6f7b1e9c04a18040f7eb44838a6db464ed9e4ef79cfd0dd4a6d48",
  "endPhotoHash": "a4a96fd2db5ad70b685ed05b8a3b423eb60cc57dfe32f8154b544b0bb36d1dcc",
  "startOdo": 40020,
  "endOdo": 40064,
  "odoAi": {
   "start": {
    "value": 40020,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 40020 km"
   },
   "end": {
    "value": 40084,
    "confidence": "medium",
    "displayRead": "ODO",
    "rawText": "ODO 40084 km"
   }
  },
  "userEdited": true,
  "distanceKm": 44,
  "usage": "general",
  "fuel": null,
  "waypoint": "",
  "docNo": "",
  "accountTitle": "",
  "tripType": "",
  "clientName": "",
  "tollCost": 0,
  "parkingCost": 0,
  "dailyAllowance": 0,
  "holidayPay": 0,
  "etcCost": 0,
  "startPhotoTakenAt": null,
  "endPhotoTakenAt": null,
  "checks": [
   {
    "code": "AI_EDITED",
    "level": "check",
    "reason": "도착 인식값 40,084km를 40,064km로 수정했습니다."
   }
  ],
  "level": "check",
  "reviewStatus": "unconfirmed",
  "confirmedBy": null,
  "confirmedAt": null
 },
 {
  "id": "T04",
  "vehicleId": "V02",
  "kind": "corporate",
  "employeeId": "E02",
  "employeeName": "김지호",
  "department": "영업2팀",
  "projectCode": "P03",
  "origin": "판교 연구소",
  "destination": "용인 본사",
  "startedAt": "2026-12-18T16:00:00+09:00",
  "endedAt": "2026-12-18T17:00:00+09:00",
  "startPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjQwLDA2NCBrbTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjIwMiIgZm9udC1zaXplPSIxNiIgZmlsbD0iI2IxYzFkMSI+REVNTyAvIFQwNCAvIFNUQVJUPC90ZXh0PjwvZz48L3N2Zz4=",
  "endPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjQwLDEwOCBrbTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjIwMiIgZm9udC1zaXplPSIxNiIgZmlsbD0iI2IxYzFkMSI+REVNTyAvIFQwNCAvIEVORDwvdGV4dD48L2c+PC9zdmc+",
  "startPhotoHash": "5fa793a59116ecb3d7054ecf6249559fe84574d9e6fae5ecd7e9d63570f03990",
  "endPhotoHash": "94a64911c4281c11cfd408d8dd5c57c77b1f37119de17bac81394b5133335547",
  "startOdo": 40064,
  "endOdo": 40108,
  "odoAi": {
   "start": {
    "value": 40064,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 40064 km"
   },
   "end": {
    "value": 40108,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 40108 km"
   }
  },
  "userEdited": false,
  "distanceKm": 44,
  "usage": "general",
  "fuel": {
   "liters": 20,
   "amount": 33600,
   "card": "personal",
   "receiptUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5GVUVMPC90ZXh0Pjx0ZXh0IHg9IjI0MCIgeT0iMTQyIiBmb250LXNpemU9IjU0IiBmaWxsPSIjZmZmIj4zMzYwMCBLUlc8L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIyMDIiIGZvbnQtc2l6ZT0iMTYiIGZpbGw9IiNiMWMxZDEiPjIwIEwgLyBERU1PPC90ZXh0PjwvZz48L3N2Zz4="
  },
  "waypoint": "",
  "docNo": "",
  "accountTitle": "",
  "tripType": "",
  "clientName": "",
  "tollCost": 0,
  "parkingCost": 0,
  "dailyAllowance": 0,
  "holidayPay": 0,
  "etcCost": 0,
  "startPhotoTakenAt": null,
  "endPhotoTakenAt": null,
  "checks": [],
  "level": "ok",
  "reviewStatus": "unconfirmed",
  "confirmedBy": null,
  "confirmedAt": null
 },
 {
  "id": "T05",
  "vehicleId": "V03",
  "kind": "corporate",
  "employeeId": "E04",
  "employeeName": "최도윤",
  "department": "품질팀",
  "projectCode": "P04",
  "origin": "수원",
  "destination": "용인 본사",
  "startedAt": "2026-12-18T07:40:00+09:00",
  "endedAt": "2026-12-18T08:10:00+09:00",
  "startPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjE1LDI0MiBrbTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjIwMiIgZm9udC1zaXplPSIxNiIgZmlsbD0iI2IxYzFkMSI+REVNTyAvIFQwNSAvIFNUQVJUPC90ZXh0PjwvZz48L3N2Zz4=",
  "endPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjE1LDI2MCBrbTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjIwMiIgZm9udC1zaXplPSIxNiIgZmlsbD0iI2IxYzFkMSI+REVNTyAvIFQwNSAvIEVORDwvdGV4dD48L2c+PC9zdmc+",
  "startPhotoHash": "182a2b7a57c698cc5210ef3ea8ab45ccc44cd5e2125890c3a93fc354c314a863",
  "endPhotoHash": "07d57213d9eb40329927bdacc7df3675654fc77879ea1f997fa3e07934060b2f",
  "startOdo": 15242,
  "endOdo": 15260,
  "odoAi": {
   "start": {
    "value": 15242,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 15242 km"
   },
   "end": {
    "value": 15260,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 15260 km"
   }
  },
  "userEdited": false,
  "distanceKm": 18,
  "usage": "commute",
  "fuel": null,
  "waypoint": "",
  "docNo": "",
  "accountTitle": "",
  "tripType": "",
  "clientName": "",
  "tollCost": 0,
  "parkingCost": 0,
  "dailyAllowance": 0,
  "holidayPay": 0,
  "etcCost": 0,
  "startPhotoTakenAt": null,
  "endPhotoTakenAt": null,
  "checks": [],
  "level": "ok",
  "reviewStatus": "confirmed",
  "confirmedBy": "E06",
  "confirmedAt": "2026-12-18T10:00:00+09:00"
 },
 {
  "id": "T06",
  "vehicleId": "V05",
  "kind": "personal",
  "employeeId": "E01",
  "employeeName": "한서진",
  "department": "영업1팀",
  "projectCode": "P01",
  "origin": "용인 본사",
  "destination": "용인 본사",
  "startedAt": "2026-12-17T08:30:00+09:00",
  "endedAt": "2026-12-17T16:40:00+09:00",
  "startPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjI1LDA4NiBrbTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjIwMiIgZm9udC1zaXplPSIxNiIgZmlsbD0iI2IxYzFkMSI+REVNTyAvIFQwNiAvIFNUQVJUPC90ZXh0PjwvZz48L3N2Zz4=",
  "endPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjI1LDIxNCBrbTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjIwMiIgZm9udC1zaXplPSIxNiIgZmlsbD0iI2IxYzFkMSI+REVNTyAvIFQwNiAvIEVORDwvdGV4dD48L2c+PC9zdmc+",
  "startPhotoHash": "d7bd413619ac39fe8a54ec93260ea39af627d0a265823c9bddc298ad31490630",
  "endPhotoHash": "cfeb4d918875236546393b9695e2925cb35cfce13936cb7b4b9b012814dd867a",
  "startOdo": 25086,
  "endOdo": 25214,
  "odoAi": {
   "start": {
    "value": 25086,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 25086 km"
   },
   "end": {
    "value": 25214,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 25214 km"
   }
  },
  "userEdited": false,
  "distanceKm": 128,
  "usage": "general",
  "fuel": null,
  "waypoint": "오창 공장",
  "docNo": "출장-2612-T06",
  "accountTitle": "여비교통비",
  "tripType": "국내출장",
  "clientName": "가상정밀",
  "tollCost": 6800,
  "parkingCost": 3000,
  "dailyAllowance": 10000,
  "holidayPay": 0,
  "etcCost": 0,
  "startPhotoTakenAt": "2026-12-17T08:30:00+09:00",
  "endPhotoTakenAt": "2026-12-17T16:40:00+09:00",
  "checks": [],
  "level": "ok",
  "reviewStatus": "confirmed",
  "confirmedBy": "E06",
  "confirmedAt": "2026-12-18T09:20:00+09:00"
 },
 {
  "id": "T07",
  "vehicleId": "V05",
  "kind": "personal",
  "employeeId": "E01",
  "employeeName": "한서진",
  "department": "영업1팀",
  "projectCode": "P03",
  "origin": "용인 본사",
  "destination": "판교 연구소",
  "startedAt": "2026-12-18T15:30:00+09:00",
  "endedAt": "2026-12-18T16:20:00+09:00",
  "startPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjI1LDIxNCBrbTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjIwMiIgZm9udC1zaXplPSIxNiIgZmlsbD0iI2IxYzFkMSI+REVNTyAvIFQwNyAvIFNUQVJUPC90ZXh0PjwvZz48L3N2Zz4=",
  "endPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjI1LDI1NiBrbTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjIwMiIgZm9udC1zaXplPSIxNiIgZmlsbD0iI2IxYzFkMSI+REVNTyAvIFQwNyAvIEVORDwvdGV4dD48L2c+PC9zdmc+",
  "startPhotoHash": "05b40e20cc23cb286d338bef1896361d38beecb90f2798895e30683ad12855ce",
  "endPhotoHash": "f580e1ec2ee47fe39ece62d0ee4aaca503b9ef138b7bca02fac9d7f5a48ca95e",
  "startOdo": 25214,
  "endOdo": 25256,
  "odoAi": {
   "start": {
    "value": 25214,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 25214 km"
   },
   "end": {
    "value": 25256,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 25256 km"
   }
  },
  "userEdited": false,
  "distanceKm": 42,
  "usage": "general",
  "fuel": null,
  "waypoint": "",
  "docNo": "출장-2612-T07",
  "accountTitle": "여비교통비",
  "tripType": "외근",
  "clientName": "예시테크",
  "tollCost": 0,
  "parkingCost": 2000,
  "dailyAllowance": 0,
  "holidayPay": 0,
  "etcCost": 0,
  "startPhotoTakenAt": "2026-12-18T15:30:00+09:00",
  "endPhotoTakenAt": "미확인",
  "checks": [
   {
    "code": "EXIF_MISSING",
    "level": "check",
    "reason": "도착 사진의 촬영 시각을 확인할 수 없습니다."
   }
  ],
  "level": "check",
  "reviewStatus": "unconfirmed",
  "confirmedBy": null,
  "confirmedAt": null
 },
 {
  "id": "T08",
  "vehicleId": "V06",
  "kind": "personal",
  "employeeId": "E03",
  "employeeName": "이수아",
  "department": "기술지원팀",
  "projectCode": "P02",
  "origin": "용인 본사",
  "destination": "평택 사업장",
  "startedAt": "2026-12-17T13:00:00+09:00",
  "endedAt": "2026-12-17T14:20:00+09:00",
  "startPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjYsMzc1IGttPC90ZXh0Pjx0ZXh0IHg9IjI0MCIgeT0iMjAyIiBmb250LXNpemU9IjE2IiBmaWxsPSIjYjFjMWQxIj5ERU1PIC8gVDA4IC8gU1RBUlQ8L3RleHQ+PC9nPjwvc3ZnPg==",
  "endPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5SQU5HRTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjE0MiIgZm9udC1zaXplPSI1NCIgZmlsbD0iI2ZmZiI+MzI1IGttPC90ZXh0Pjx0ZXh0IHg9IjI0MCIgeT0iMjAyIiBmb250LXNpemU9IjE2IiBmaWxsPSIjYjFjMWQxIj5ERU1PIC8gVDA4IC8gRU5EPC90ZXh0PjwvZz48L3N2Zz4=",
  "startPhotoHash": "e2e4a1e97b0bebfc75fe34ed95aa093f34e73f52fc5ce58b7b8f39f4a5afd8f2",
  "endPhotoHash": "5e156079297790cad1dd9ce5fa19bcbcfd336f55ebd33fe77712810d2c0b61d3",
  "startOdo": 6375,
  "endOdo": 6435,
  "odoAi": {
   "start": {
    "value": 6375,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 6375 km"
   },
   "end": {
    "value": null,
    "confidence": "low",
    "displayRead": "RANGE",
    "rawText": "325 km"
   }
  },
  "userEdited": true,
  "distanceKm": 60,
  "usage": "general",
  "fuel": null,
  "waypoint": "",
  "docNo": "출장-2612-T08",
  "accountTitle": "여비교통비",
  "tripType": "외근",
  "clientName": "가상모듈",
  "tollCost": 3000,
  "parkingCost": 0,
  "dailyAllowance": 0,
  "holidayPay": 0,
  "etcCost": 1000,
  "startPhotoTakenAt": "2026-12-17T13:00:00+09:00",
  "endPhotoTakenAt": "2026-12-17T14:20:00+09:00",
  "checks": [
   {
    "code": "MANUAL_ODO",
    "level": "check",
    "reason": "도착 사진에서 주행 가능 거리만 인식해 누적거리를 직접 입력했습니다."
   }
  ],
  "level": "check",
  "reviewStatus": "unconfirmed",
  "confirmedBy": null,
  "confirmedAt": null
 },
 {
  "id": "T09",
  "vehicleId": "V04",
  "kind": "corporate",
  "employeeId": "E05",
  "employeeName": "정하린",
  "department": "연구개발팀",
  "projectCode": "P04",
  "origin": "용인 본사",
  "destination": "수원 센터",
  "startedAt": "2026-12-17T08:00:00+09:00",
  "endedAt": "2026-12-17T08:45:00+09:00",
  "startPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjgsMDYwIGttPC90ZXh0Pjx0ZXh0IHg9IjI0MCIgeT0iMjAyIiBmb250LXNpemU9IjE2IiBmaWxsPSIjYjFjMWQxIj5ERU1PIC8gVDA5IC8gU1RBUlQ8L3RleHQ+PC9nPjwvc3ZnPg==",
  "endPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjgsMDgwIGttPC90ZXh0Pjx0ZXh0IHg9IjI0MCIgeT0iMjAyIiBmb250LXNpemU9IjE2IiBmaWxsPSIjYjFjMWQxIj5ERU1PIC8gVDA5IC8gRU5EPC90ZXh0PjwvZz48L3N2Zz4=",
  "startPhotoHash": "77695e71ba47d898f0005746c3ec50bbf366a41c898938eb1ec327421bc3613a",
  "endPhotoHash": "85dc5e72430f8159ea7de6c0010690b7bf743ba5275abf18ac01c50e3370cec2",
  "startOdo": 8060,
  "endOdo": 8080,
  "odoAi": {
   "start": {
    "value": 8060,
    "confidence": "medium",
    "displayRead": "ODO",
    "rawText": "ODO 8060 km"
   },
   "end": {
    "value": 8080,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 8080 km"
   }
  },
  "userEdited": false,
  "distanceKm": 20,
  "usage": "general",
  "fuel": null,
  "waypoint": "",
  "docNo": "",
  "accountTitle": "",
  "tripType": "",
  "clientName": "",
  "tollCost": 0,
  "parkingCost": 0,
  "dailyAllowance": 0,
  "holidayPay": 0,
  "etcCost": 0,
  "startPhotoTakenAt": null,
  "endPhotoTakenAt": null,
  "checks": [
   {
    "code": "LOW_CONFIDENCE",
    "level": "check",
    "reason": "출발 숫자가 흐려 운전자가 원본과 대조했습니다."
   }
  ],
  "level": "check",
  "reviewStatus": "unconfirmed",
  "confirmedBy": null,
  "confirmedAt": null
 },
 {
  "id": "T10",
  "vehicleId": "V04",
  "kind": "corporate",
  "employeeId": "E05",
  "employeeName": "정하린",
  "department": "연구개발팀",
  "projectCode": "P04",
  "origin": "수원 센터",
  "destination": "용인 본사",
  "startedAt": "2026-12-18T09:30:00+09:00",
  "endedAt": "2026-12-18T10:25:00+09:00",
  "startPhotoUrl": "",
  "endPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjgsMTA1IGttPC90ZXh0Pjx0ZXh0IHg9IjI0MCIgeT0iMjAyIiBmb250LXNpemU9IjE2IiBmaWxsPSIjYjFjMWQxIj5ERU1PIC8gVDEwIC8gRU5EPC90ZXh0PjwvZz48L3N2Zz4=",
  "startPhotoHash": "",
  "endPhotoHash": "afe7b1c9091b3b122aeed399c9df51627ae5969221d26f6917233c5fa9019126",
  "startOdo": 8080,
  "endOdo": 8105,
  "odoAi": {
   "start": {
    "value": null,
    "confidence": "low",
    "displayRead": "NONE",
    "rawText": ""
   },
   "end": {
    "value": 8105,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 8105 km"
   }
  },
  "userEdited": true,
  "distanceKm": 25,
  "usage": "general",
  "fuel": null,
  "waypoint": "",
  "docNo": "",
  "accountTitle": "",
  "tripType": "",
  "clientName": "",
  "tollCost": 0,
  "parkingCost": 0,
  "dailyAllowance": 0,
  "holidayPay": 0,
  "etcCost": 0,
  "startPhotoTakenAt": null,
  "endPhotoTakenAt": null,
  "checks": [
   {
    "code": "START_PHOTO_MISSING",
    "level": "check",
    "reason": "출발 사진 누락으로 직전 도착값을 확인 후 입력했습니다."
   }
  ],
  "level": "check",
  "reviewStatus": "unconfirmed",
  "confirmedBy": null,
  "confirmedAt": null
 },
 {
  "id": "T11",
  "vehicleId": "V03",
  "kind": "corporate",
  "employeeId": "E04",
  "employeeName": "최도윤",
  "department": "품질팀",
  "projectCode": "P02",
  "origin": "용인 본사",
  "destination": "평택 사업장",
  "startedAt": "2026-12-19T11:00:00+09:00",
  "endedAt": null,
  "startPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjE1LDI2MCBrbTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjIwMiIgZm9udC1zaXplPSIxNiIgZmlsbD0iI2IxYzFkMSI+REVNTyAvIFQxMSAvIFNUQVJUPC90ZXh0PjwvZz48L3N2Zz4=",
  "endPhotoUrl": "",
  "startPhotoHash": "4dc93dc6e92ee35fee622d5a87e0fef696c343b6f9bf3ca7338758993842fa55",
  "endPhotoHash": "",
  "startOdo": 15260,
  "endOdo": null,
  "odoAi": {
   "start": {
    "value": 15260,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 15260 km"
   },
   "end": null
  },
  "userEdited": false,
  "distanceKm": null,
  "usage": "general",
  "fuel": null,
  "waypoint": "",
  "docNo": "",
  "accountTitle": "",
  "tripType": "",
  "clientName": "",
  "tollCost": 0,
  "parkingCost": 0,
  "dailyAllowance": 0,
  "holidayPay": 0,
  "etcCost": 0,
  "startPhotoTakenAt": null,
  "endPhotoTakenAt": null,
  "checks": [],
  "level": "ok",
  "reviewStatus": "unconfirmed",
  "confirmedBy": null,
  "confirmedAt": null
 },
 {
  "id": "T90",
  "vehicleId": "V02",
  "kind": "corporate",
  "employeeId": "E04",
  "employeeName": "최도윤",
  "department": "품질팀",
  "projectCode": "P04",
  "origin": "용인 본사",
  "destination": "수원 센터",
  "startedAt": "2026-12-18T12:00:00+09:00",
  "endedAt": "2026-12-18T13:30:00+09:00",
  "startPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjQwLDA2MCBrbTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjIwMiIgZm9udC1zaXplPSIxNiIgZmlsbD0iI2IxYzFkMSI+REVNTyAvIFQ5MCAvIFNUQVJUPC90ZXh0PjwvZz48L3N2Zz4=",
  "endPhotoUrl": "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0ODAiIGhlaWdodD0iMjQwIiB2aWV3Qm94PSIwIDAgNDgwIDI0MCI+PHJlY3Qgd2lkdGg9IjQ4MCIgaGVpZ2h0PSIyNDAiIHJ4PSIxNiIgZmlsbD0iIzE0MjAzMyIvPjxnIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj48dGV4dCB4PSIyNDAiIHk9IjU0IiBmb250LXNpemU9IjE3IiBmaWxsPSIjOWNjNmVhIj5PRE88L3RleHQ+PHRleHQgeD0iMjQwIiB5PSIxNDIiIGZvbnQtc2l6ZT0iNTQiIGZpbGw9IiNmZmYiPjQwLDA2NCBrbTwvdGV4dD48dGV4dCB4PSIyNDAiIHk9IjIwMiIgZm9udC1zaXplPSIxNiIgZmlsbD0iI2IxYzFkMSI+REVNTyAvIFQ5MCAvIEVORDwvdGV4dD48L2c+PC9zdmc+",
  "startPhotoHash": "82ddabd525f91bc6f3a814b2b42f8766361fbca790b9906999c319d6b41bb086",
  "endPhotoHash": "b9b561c944f68aa7ab0d2d1933cd664163920630099418e868007b06c9759466",
  "startOdo": 40050,
  "endOdo": 40064,
  "odoAi": {
   "start": {
    "value": 40060,
    "confidence": "medium",
    "displayRead": "ODO",
    "rawText": "ODO 40060 km"
   },
   "end": {
    "value": 40064,
    "confidence": "high",
    "displayRead": "ODO",
    "rawText": "ODO 40064 km"
   }
  },
  "userEdited": true,
  "distanceKm": 14,
  "usage": "general",
  "fuel": null,
  "waypoint": "",
  "docNo": "",
  "accountTitle": "",
  "tripType": "",
  "clientName": "",
  "tollCost": 0,
  "parkingCost": 0,
  "dailyAllowance": 0,
  "holidayPay": 0,
  "etcCost": 0,
  "startPhotoTakenAt": null,
  "endPhotoTakenAt": null,
  "checks": [
   {
    "code": "ODO_BACKWARD",
    "level": "mismatch",
    "reason": "출발 누적 주행거리 40,050km가 직전 도착 40,064km보다 작습니다."
   },
   {
    "code": "AI_EDITED",
    "level": "check",
    "reason": "출발 사진에서 읽은 값 40,060km와 입력값 40,050km가 다릅니다."
   }
  ],
  "level": "mismatch",
  "reviewStatus": "unconfirmed",
  "confirmedBy": null,
  "confirmedAt": null
 }
];

export const reservationsJson = [
 {
  "id": "R01",
  "vehicleId": "V01",
  "employeeId": "E01",
  "employeeName": "한서진",
  "startAt": "2026-12-18T08:30:00+09:00",
  "endAt": "2026-12-18T10:30:00+09:00",
  "destination": "평택 사업장",
  "status": "returned",
  "tripId": "T01",
  "cancelReason": null,
  "updatedAt": "2026-12-18T10:30:00+09:00"
 },
 {
  "id": "R02",
  "vehicleId": "V01",
  "employeeId": "E02",
  "employeeName": "김지호",
  "startAt": "2026-12-18T11:00:00+09:00",
  "endAt": "2026-12-18T13:30:00+09:00",
  "destination": "평택 고객사",
  "status": "returned",
  "tripId": null,
  "cancelReason": null,
  "updatedAt": "2026-12-18T13:30:00+09:00"
 },
 {
  "id": "R03",
  "vehicleId": "V01",
  "employeeId": "E03",
  "employeeName": "이수아",
  "startAt": "2026-12-18T14:00:00+09:00",
  "endAt": "2026-12-18T15:30:00+09:00",
  "destination": "용인 본사",
  "status": "returned",
  "tripId": "T02",
  "cancelReason": null,
  "updatedAt": "2026-12-18T15:15:00+09:00"
 },
 {
  "id": "R04",
  "vehicleId": "V03",
  "employeeId": "E04",
  "employeeName": "최도윤",
  "startAt": "2026-12-19T11:00:00+09:00",
  "endAt": "2026-12-19T15:00:00+09:00",
  "destination": "평택 사업장",
  "status": "in_use",
  "tripId": "T11",
  "cancelReason": null,
  "updatedAt": "2026-12-19T11:00:00+09:00"
 },
 {
  "id": "R05",
  "vehicleId": "V01",
  "employeeId": "E01",
  "employeeName": "한서진",
  "startAt": "2026-12-19T14:00:00+09:00",
  "endAt": "2026-12-19T16:00:00+09:00",
  "destination": "판교 연구소",
  "status": "active",
  "tripId": null,
  "cancelReason": null,
  "updatedAt": "2026-12-16T10:00:00+09:00"
 },
 {
  "id": "R06",
  "vehicleId": "V01",
  "employeeId": "E03",
  "employeeName": "이수아",
  "startAt": "2026-12-19T16:00:00+09:00",
  "endAt": "2026-12-19T18:00:00+09:00",
  "destination": "수원 센터",
  "status": "active",
  "tripId": null,
  "cancelReason": null,
  "updatedAt": "2026-12-16T10:00:00+09:00"
 },
 {
  "id": "R07",
  "vehicleId": "V02",
  "employeeId": "E05",
  "employeeName": "정하린",
  "startAt": "2026-12-19T14:00:00+09:00",
  "endAt": "2026-12-19T16:00:00+09:00",
  "destination": "오창 공장",
  "status": "active",
  "tripId": null,
  "cancelReason": null,
  "updatedAt": "2026-12-16T10:00:00+09:00"
 },
 {
  "id": "R08",
  "vehicleId": "V01",
  "employeeId": "E02",
  "employeeName": "김지호",
  "startAt": "2026-12-19T14:30:00+09:00",
  "endAt": "2026-12-19T15:30:00+09:00",
  "destination": "평택 사업장",
  "status": "cancelled",
  "tripId": null,
  "cancelReason": "출장 일정 변경",
  "updatedAt": "2026-12-16T10:00:00+09:00"
 },
 {
  "id": "R09",
  "vehicleId": "V04",
  "employeeId": "E02",
  "employeeName": "김지호",
  "startAt": "2026-12-19T13:00:00+09:00",
  "endAt": "2026-12-19T17:00:00+09:00",
  "destination": "판교 연구소",
  "status": "cancelled_by_admin",
  "tripId": null,
  "cancelReason": "정기 점검",
  "updatedAt": "2026-12-16T10:00:00+09:00"
 },
 {
  "id": "R10",
  "vehicleId": "V02",
  "employeeId": "E01",
  "employeeName": "한서진",
  "startAt": "2026-12-21T09:00:00+09:00",
  "endAt": "2026-12-21T12:00:00+09:00",
  "destination": "판교 연구소",
  "status": "active",
  "tripId": null,
  "cancelReason": null,
  "updatedAt": "2026-12-16T10:00:00+09:00"
 }
];

export const projectsJson = [
 {
  "code": "P01",
  "name": "오창 검사라인 구축"
 },
 {
  "code": "P02",
  "name": "평택 현장 대응"
 },
 {
  "code": "P03",
  "name": "판교 기술 협의"
 },
 {
  "code": "P04",
  "name": "공통 업무"
 }
];
