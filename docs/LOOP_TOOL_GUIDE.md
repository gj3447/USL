# 루프 CLI의 상황별 사용 그래프

`loop-guide`는 기존 루프 CLI를 고르는 **읽기 전용 도구**다. HOW_TO_LOOP_ENGINEERING의
Tool·Step·Command·Owner·Source·Evidence 그래프에서 필요한 부분을 선택한다.
원 도구나 사용 설명서를 복제해 새 정본으로 만들지 않는다.

```sh
loop-guide list
loop-guide select --intent evaluate
loop-guide show loop-eval
loop-guide graph loop-eval
loop-guide check
```

| 상황(`--intent`) | 선택 | 사용하는 때 |
|---|---|---|
| `execute` | `loop-mini` | 범위가 정해진 과제를 실행→관측→다음 행동으로 처리할 때 |
| `edit` | `loop-aider` | 코드 편집을 대상 저장소의 관련 시험과 연결할 때 |
| `evaluate` | `loop-eval` | 고정 입력·후보·단언으로 결과를 비교하거나 평가 경로를 바꿀 때 |
| `inspect` | 에이전트 루프 불필요 | 설치 상태·도움말만 확인할 때 |
| `direct` | 에이전트 루프 불필요 | 한 번의 직접 실행으로 끝나는 단순 작업 |

이는 명시한 상황과 선언의 대조다. 자유문장의 의미를 자동 판정하거나 최적 도구를
보장하는 추천 모델이 아니다. `select`와 `show`는 다음 정보를 함께 반환한다.

- 원 소유자가 적은 사용 조건과 사용하지 않을 조건
- 입력·출력, 선행 단계, 모델/편집 권한 등 필요한 준비
- 횟수·시간·비용 예산과 실제 적용 전에 결정할 사항
- 명령 **예제**, 기대 결과, 실패·중단 뒤 확인할 내용
- 선언한 버전, 소유자, 원문 URL·읽은 범위·시점, 역사적 실행 근거

예제는 그대로 실행할 argv가 아니다. mini/Aider는 허용된 대상 작업공간과 실제 시험
명령을 선택해야 한다. echo 예제의 `fixtures/cli/...` 경로는 등록된 원 소유 checkout
기준이다. 실제 작업의 evaluator 설정은 그 작업 소유 경로를 사용한다.

`GUIDANCE_MATCH`는 실행 가능 판정이 아니다. 모든 카드에 `readiness: NOT_CHECKED`,
`execution: NOT_EXECUTED`, `authorization: NOT_GRANTED`를 표시한다. 설치 판 확인은
`loop-tools doctor`, 실제 실행은 각 도구와 owner의 권한·모델·예산 계약을 따른다.
`loop-eval`은 echo/local provider를 모델 없이 쓸 수 있지만, 다른 provider/grader는
모델 호출을 할 수 있다. 계정 한도에 도달했다고 API key·유료 provider로 우회하지 않는다.

## 그래프와 출처

공개 [선택 catalog](../connections/loop-tools/catalog.json)는 CLI alias와 기존 tool/step ID,
상황·입출력·준비·예산을 연결하는 **SECONDARY_AI 적용안**이다. 원문 `when/not_when`,
명령·효과·실패 대응·근거는 원 소유자의 고정 파일에서 읽는다. 해당 4개 파일의 SHA-256이
달라지면 `SOURCE_CHANGED`로 중단하고 자동으로 pin을 갱신하지 않는다.

`graph` 출력은 inline context를 가진 JSON-LD다. 원 소유자의 URI 생성 규칙과
`how:Step → how:hasCommand → how:Command → how:usesTool → how:Tool → how:ownedBy → Owner`
관계를 유지한다. 출처 연결은 PROV-O `wasDerivedFrom`을 사용한다.
입출력·상황·예산 추가분은 `urn:usl:tool-guide:` 어휘와 별도 UsageProfile ID로 구분한다.
이 프로젝트 어휘를 보편 표준이라고 주장하지 않는다.

선택한 CLI와 선행 단계/근거만 포함하며 다른 도구를 자동 활성화하지 않는다.
`check`는 byte pin·ID·관계 끝점 타입·선행 단계 순환·CLI 바인딩을 검사한다.
명령 실행·모델 정확도·학습 효능이나 현재 원격 문서 상태를 검사하지 않는다.

## 로컬 연결과 재현

현재 사용자 계정의 `loop-guide` launcher는 이 저장소의
[scripts/loop-guide.py](../scripts/loop-guide.py)를 호출한다. Python 표준 라이브러리만 필요하며
다른 작업 폴더에서도 조회할 수 있다. source root는 Git에서 제외한
`.usl/local/loop-guide.json`에만 둔다. 공개 catalog/출력에는 실제 설치 경로나 자격 값을
추가하지 않는다. 이미 존재하는 다른 launcher나 등록은 덮어쓰지 않는다.

다른 Linux 장비에서는 소유자가 준비한 고정 source checkout을 아래 형식으로 등록하고
`python3 scripts/loop-guide.py --binding <로컬파일> ...`를 호출한다. source bytes가 맞아야
하며, 명령 실행 권한이나 모델 자격은 이 파일의 필드가 아니다.

```json
{"schema":"usl-loop-guide-binding/v1","sourceRoot":"/owner-selected/HOW_TO_LOOP_ENGINEERING"}
```

```sh
python3 -B test/test_loop_guide.py -v
python3 scripts/loop-guide.py check
```

이 사용 안내의 instruction-routing task는 **`loop-tools`**다. `loop`만으로는 이 안내를
추가 로딩하지 않는다. `loop-tools`가 기존 `loop`·`cli` 조건을 확장해 정확한 사용 안내를
선택한다. 예: `instruction_routes(cwd=USL, tasks=["loop-tools"], paths=["scripts/loop-guide.py"])`.
조회는 원문 읽기·구조 검사와 별개이며 command 문자열을 subprocess로 실행하지 않는다.
