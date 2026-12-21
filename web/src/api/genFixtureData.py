# fixtures/*.json -> web/src/api/fixtureData.ts (저장소 루트에서 실행)
import json
out = ["// fixtures/*.json(연서, 서버와 같은 기준 데이터)을 그대로 옮긴 사본. 직접 고치지 말고 다시 만든다.",
       "// 다시 만들기: python3 web/src/api/genFixtureData.py  (저장소 루트에서)",
       "// web/ 밖 파일을 Vite가 바로 import하지 못하고 tsconfig에 resolveJsonModule이 없어서 TS로 옮겼다.",
       "/* eslint-disable */", ""]
for name in ['employees', 'vehicles', 'trips', 'reservations', 'projects']:
    data = json.load(open(f'fixtures/{name}.json'))
    out.append(f"export const {name}Json = {json.dumps(data, ensure_ascii=False, indent=1)};\n")
open('web/src/api/fixtureData.ts', 'w').write("\n".join(out))
