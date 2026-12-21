# 사내 LLM API (주최 측 안내 정리)

12/19 현장에서 받은 "사내 LLM API 사용 안내(학생용)"를 정리했습니다. **이 키로 서비스가 잘 동작하면 가산점이고 심사에 반영됩니다.** 키 값은 이 저장소 어디에도 적지 않습니다.

## 접속 정보

| 항목 | 값 |
| --- | --- |
| OpenAI 형식 주소 (`base_url`) | `http://<사내-LLM-주소>/llm/v1` |
| Claude(Anthropic) 형식 주소 (`base_url`) | `http://<사내-LLM-주소>/llm` |
| API 키 | 담당자가 따로 전달 (`(담당자가 따로 전달)`) |
| 모델명 | `qwen3.5:27b` (이 모델만 가능) |
| 입력 | 텍스트, **이미지** |
| 한 번에 넣을 수 있는 양 | 입력 + 출력 약 32,000 토큰 |

- **사내 Wi-Fi `사내 Wi-Fi`에 연결된 기기에서만 접속됩니다.** 외부 인터넷(우리 GCP 서버 포함)에서는 접속되지 않습니다.
- 접속이 안 되면 주소가 바뀌었을 수 있으니 담당자에게 확인합니다.

## 꼭 지킬 것

- **최종 평가 때만 씁니다.** GPU 한 장으로 요청을 한 번에 1건씩 처리하고 회사 업무 시스템과 같이 씁니다. 개발·실험 중에는 쓰지 말라고 안내받았습니다.
- 요청은 **한 건씩 차례로** 보냅니다. 동시에 여러 개를 보내거나 반복문으로 계속 보내지 않습니다.
- 타임아웃은 60초 이상. 늦는 것은 고장이 아니라 대기입니다. 실패하면 몇 초 기다린 뒤 다시 보냅니다.
- **생각 과정을 끕니다.** 안 끄면 약 10배 느립니다("1+1은?" 10초 → 1초).
  - OpenAI 형식: `reasoning_effort="none"`
  - Claude 형식: `thinking={"type": "disabled"}`. 켜 두면 생각이 `max_tokens`를 다 써서 답이 비어 올 수 있습니다.
- 큰 사진은 긴 변을 1,600픽셀 정도로 줄여서 보냅니다. 이미지 1장에 약 1초.
- 통신이 암호화되지 않은 HTTP입니다. 개인정보나 민감한 자료는 보내지 않습니다.
- 키를 GitHub, 메신저 등에 올리지 않고 코드에 직접 적지 않습니다. 환경 변수(`LLM_KEY`)로 넣습니다. 키는 행사가 끝나면 못 씁니다.
- 대화(텍스트·이미지)만 됩니다. 임베딩, 다른 모델은 안 됩니다.

## 호출 예시 (OpenAI 형식, 이미지 + JSON)

```python
import os, base64, json
from openai import OpenAI

client = OpenAI(base_url="http://<사내-LLM-주소>/llm/v1", api_key=os.environ["LLM_KEY"])
b64 = base64.b64encode(open("odometer.jpg", "rb").read()).decode()
schema = {"type": "object", "properties": {"odometer_km": {"type": ["integer", "null"]}}, "required": ["odometer_km"]}

r = client.chat.completions.create(
    model="qwen3.5:27b",
    reasoning_effort="none",
    response_format={"type": "json_schema", "json_schema": {"name": "odometer", "schema": schema}},
    messages=[{"role": "user", "content": [
        {"type": "text", "text": "계기판 사진에서 누적 주행거리를 읽어줘."},
        {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + b64}},
    ]}],
)
print(json.loads(r.choices[0].message.content))
```

PNG면 `data:image/png;base64,`. curl로는 `POST /llm/v1/chat/completions`에 `Authorization: Bearer $LLM_KEY`.

## 오류

| 증상 | 원인 | 해결 |
| --- | --- | --- |
| `401 invalid api key` | 키가 없거나 틀림 | 환경 변수 확인 |
| `400 model must be qwen3.5:27b` | 모델명이 다르거나 빠짐 | `model="qwen3.5:27b"` |
| `404 not found` | 주소가 틀렸거나 지원 안 하는 기능 | 주소 확인 |
| 연결이 안 됨 | 사내 Wi-Fi가 아니거나 주소가 바뀜 | `사내 Wi-Fi` 확인, 담당자 문의 |
| 응답이 매우 늦음 | 앞 요청 대기 중이거나 생각이 켜짐 | 기다리기, 생각 끄기 |
| 답이 비어 있음 (Claude 형식) | 생각이 `max_tokens`를 다 씀 | 생각 끄기 |

## 우리 서비스에 붙이는 방법

GCP 서버는 사내망에 못 들어갑니다(12/19 11:45 확인: 서버에서 접속 시도 실패). 두 가지 방법이 있습니다.

1. **노트북에서 전체를 띄우기 (기본 계획).** 사내 Wi-Fi에 붙은 노트북에서 `docker-compose up`으로 같은 앱을 띄우고 `AI_PROVIDER=local`로 돌립니다. 가장 단순하고 확실합니다. 최종 평가·발표 시연은 이 방식으로 합니다.
   - 바꾸기: `.env`에 `LLM_KEY`를 넣고 `./tools/ai-switch.sh local`. 사내 LLM에 한 번만 짧게 물어 연결을 확인한 뒤에만 바꾸고, 안 되면 그대로 둡니다. 되돌리기는 `./tools/ai-switch.sh anthropic`.
2. **노트북을 다리로 쓰기 (시간이 남으면).** 사내 Wi-Fi 노트북에서 `ssh -R`로 GCP 서버에 터널을 열어, prod 서버가 노트북을 거쳐 사내 LLM을 부르게 합니다. prod 주소 하나로 끝나지만 노트북이 꺼지면 끊깁니다.

평소 prod·dev 서버는 외부 AI(Claude 등)로 돌리고, 모델은 환경 변수로만 바꿉니다([planning/team-plan.md](archive/hackathon/planning/team-plan.md) 2.1).
