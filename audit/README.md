# 검증 기록

## 2026-12-09 파일 수·복원 중단·N-Triples 구문

- Linux / Node 24.20.0에서 4바이트 파일 1,024개를 내보낸 뒤 원본을 삭제하고 복원했다. 모든 파일의 SHA-256, 경로와 세 ID가 일치했다. 1,025개 요청은 출력 디렉터리를 비워 둔 채 거부됐다.
- 합계 12 MiB인 파일 8개에는 빈 파일과 64 KiB 경계 양옆의 크기를 포함했다. 복원 예산이 합계보다 1바이트 작으면 목적지를 예약하기 전에 거부했다. 별도 CLI 프로세스가 마지막 파일을 복사하는 중에 종료했을 때 미완료 예약만 남았고, 같은 이름으로 재시도하면 거부됐다. 새 이름에서는 전체 파일의 해시·ID를 확인했고 이후 같은 이름의 정상 재요청은 완료 결과를 재사용했다.
- **복원한 SQLite 보관본을 다시 사용할 때.** Linux / Node 24.20.0에서 WAL 모드 DB를 복원하고 SQLite를 열기 전에는 같은 목적지를 재사용했다. `DatabaseSync(path, { readOnly: true })`로 열어 무결성 검사와 조회를 한 뒤 닫으면 8,192바이트 DB의 SHA-256은 그대로였지만 `-wal`(0바이트)과 `-shm`(32,768바이트)이 생겼다. 두 파일이 고정 목록에 없어 같은 목적지 재사용은 `unexpected bundle tree entry`로 거부됐다. 새 목적지에 다시 복원한 뒤, 그 안의 독립 백업 DB를 작업 디렉터리에 복사해 조회하자 보관본 재검증은 통과했다. 이 복사 방법의 시험 대상은 SQLite 백업 API가 이미 완성한 단일 파일이다. [SQLite의 읽기 전용 WAL 동작](https://sqlite.org/wal.html#read_only_databases)
- [W3C RDF 1.1 N-Triples manifest의 고정 판본](https://github.com/w3c/rdf-tests/blob/5d724d7c47aa213e62d396e914093b80c734fb34/rdf/rdf11/rdf-n-triples/manifest.ttl)에 열거된 70개 입력을 USL `read-rdf`로 읽었다. 정상 41개를 수용하고 비정상 29개를 거부했다. 판정 범위는 이 판본의 구문 그룹이다.
- [대용량 왕복 실행](https://github.com/gj3447/USL/actions/runs/48233498648)에서 Linux / Node 22가 내보낸 파일 7개, 합계 512 MiB를 Windows / Node 24에서 복원했다. Windows가 복원된 파일로 만든 새 번들을 별도 Linux / Node 22 러너가 다시 복원했다. [시험 도구](../scripts/check-portable-roundtrip.py)로 양쪽에서 각 파일의 해시·경로·세 ID를 대조하고 함께 운송한 그래프를 열어 역할·순서를 확인했다. 합성 파일은 압축하기 쉬우며 전송용 ZIP은 방향별 약 1.62 MB였다. 512 MiB는 복원한 내용의 크기다.

## 2026-12-06 운영 오류·장치 복원·저장소 장애·표준 미확립 범위

- **운영 오류율.** 확인한 저장소 기록에는 운영 요청의 전체 수와 실패 수를 같은 기간·판본으로 집계한 원자료가 없었다.
  2026-11-07 00:00 UTC부터 2026-12-06 13:30:45 UTC까지 `master` push의 GitHub 실행은
  `Verify` 6회 중 3회 성공·3회 실패, `Portable transfer` 6회 모두 성공이었다.
  로컬 SDK 단기 시험은 고정 KG 예제에 대해 8개 클라이언트로 125배치를 실행했다.
  정상 요청 800건은 기대한 두 단계 경로와 원문 digest를 반환했고, 잘못된 홉 예산 200건은 소유자 읽기 전에 거부됐다.
  CI 실행과 약 1초 길이의 시험은 운영 요청 실패율의 분모에 포함하지 않는다.
- **원본 없이 복원.** [Linux 생산·세 OS 소비 실행](https://github.com/gj3447/USL/actions/runs/47655399412)의
  번들 및 보고서 7개를 GitHub가 기록한 SHA-256과 대조했다. Linux·macOS·Windows × Node 22·24의 보고서에서
  두 파일의 바이트·native/revision/representation ID, 역할, 번들 digest가 일치했다. 같은 번들을
  네트워크가 분리된 로컬 프로세스에서 다시 복원했고, 한 바이트가 바뀐 복사본은 새 목적지를 게시하기 전에 거부됐다.
  이 경로의 입력 크기는 22바이트다. CP07의 물리 장치 A→B→A, 대용량 예산 및 전체 작업공간 복원은 별도 인수 조건이다.
- **저장소 장애.** SQLite WAL·FULL 동기화에서 64개 행과 revision을 한 트랜잭션으로 변경한 뒤 커밋 직전과 직후에
  writer를 종료했다. 두 경우 모두 owner는 `WRITE_IN_PROGRESS`를 보존했고, 실제 DB의 `integrity_check`, revision,
  정렬된 ID와 각 4 KiB payload를 대조한 뒤에만 복구를 진행했다. 직전은 기준 1행, 직후는 65행이었다.
  SQLite 백업 API로 얻은 독립 이미지와 owner lease로 USL 번들을 만들고, 원본 DB·백업 작업 디렉터리·최초 번들을
  제거한 뒤 운송 사본에서 파일과 DB 내용을 다시 검증했다.
  이 시험이 드러낸 `OWNER_FROZEN`과 명시한 파일 목록 해시 조합의 복원 거부를 수정했다.
  재현 명령은 Linux의 `node --import tsx --test test/sqlite-owner.integration.ts`다.
  별도 [ext4 장애 이미지 워크플로](../.github/workflows/ext4-cut.yml)는 일회용 러너에 만든 디스크에만 접근한다.
  초기 상태를 동기화한 뒤 커밋 경계에서 추가 I/O를 멈추고, 파일시스템을 freeze·flush하지 않고 하위 이미지를 복사한다.
  원래 마운트를 내린 뒤 같은 위치에 복사본을 마운트하여 동일한 SQLite·USL 단언을 실행하고 오프라인 fsck를 검사한다.
  이 방식에서 보존하는 것은 블록 장치에 도달한 쓰기다. 물리 전원 차단과 장치 자체의 휘발성 캐시는 별도다.
- **표준 적합성.** registry revision 11의 미확립 34개(기술 33개, 초안 추적 1개)를 정확한 active pin으로 조회했다.
  모두 등록 엔진·실행 경로가 없고 선택 결과는 `HOLD / RESEARCH_REQUIRED`였다.
  [W3C RDF 1.2 N-Triples 구문 그룹](https://github.com/w3c/rdf-tests/tree/5d724d7c47aa213e62d396e914093b80c734fb34/rdf/rdf12/rdf-n-triples/syntax)의
  34개 사례를 별도로 현재 RDF 1.1 reader에 입력했다. RDF 1.1 정상 대조는 성공했고 RDF 1.2 정상 8건·비정상 26건은 모두 거부됐다.
  RDF 1.2 정상 입력을 처리하지 못하므로 그 구문 그룹에 대한 완전 적합성 주장은 기각한다.
  나머지 기술들의 독립 표준 시험 결과는 미확립으로 유지한다.
  재현 명령은 `node --import tsx scripts/check-open-standard-profiles.ts --fetch`다. 오프라인에서는 동일 판본의 구문 디렉터리 경로를 준다.

## 2026-11-29 인덱스 문맥의 8 KiB 인수 검증

`af4f846`의 SDK `compactIndexedAgentContext`와 수신 캐시를 Linux/Node 24.20.0에서 확인했다.
인덱스 패킷은 검증된 v1 `FULL` 텍스트로 복원되며, 호스트가 제공한 기대 다이제스트에 맞는
본문을 캐시에 보관한다. [사용법과 형식](../docs/COMPACT_CONTEXT.md#sdk-인덱스-전송).

| 요구사항 추적 사례 | 기존 USL compact | 인덱스 전송 |
|---|---:|---:|
| 역할 | 12,917 B | 7,954 B |
| 속성 | 13,093 B | 8,095 B |
| 대상 | 12,920 B | 7,964 B |
| 캐시 | 12,947 B | 7,980 B |

인덱스 전송은 네 사례 모두 8,192바이트 이내였다. 직접 조회, v1 compact, 인덱스 전송의
검증 답변 digest가 모두 일치했다. 없는 요구, 역할 교체, 오래된 그래프·Git blob의 네 반례도
각 경로가 거부했다. 같은 준비를 재사용하고 Git 검증까지 수행한 p50은 직접 조회 4.581 ms,
v1 compact 5.891 ms, 인덱스 전송 7.648 ms였다. 준비를 매번 수행한 p50은 각각 4.681 ms,
13.166 ms, 14.340 ms였다. 각 방식과 준비 조건의 표본은 40개다. [재현 코드](../scripts/benchmark-requirement-trace.ts).

송수신·캐시·탐색 집중 검사 61개, 타입 검사, 빌드·설치 패키지 검사, 공학 기록 일치 검사와
문맥 RDF/SHACL 검사가 통과했다. 패킷의 감소는 전송 구간에서 측정했다. 같은 v1을 복원해
모델에 보내는 환경에는 복원 후 입출력 측정이 필요하다.

## 2026-11-29 요구사항 추적 A/B

`fd7ae8c`에서 아래 명령으로 실행했다. Linux/Node 24.20.0에서 `b4cc150`의 39,827바이트
문맥 개선 그래프와 역할 프로필을 사용했다. 두 방식에 같은 스냅샷과 같은 Git 원문 조회를
제공했다. 직접 조회는 이 질의에 필요한 세 관계를 인덱싱했다. USL은 전체 닫힌 프로필을
검사하고 역할 경로를 compact 문맥으로 직렬화했다. 측정은 스냅샷을 메모리에 올린 다음 시작했다.

```sh
node --import tsx scripts/benchmark-requirement-trace.ts
```

- 두 방식 모두 정상 4건의 역할 경로와 구현·검사 파일 인용 8건의 경로·commit·Git blob을
  맞혔다. 같은 답으로 정규화한 결과의 digest도 일치했다. 없는 요구사항, 역할 교체, 그래프
  변경은 원문 조회 전에 거부했다. 오래된 Git blob(`21d3f3a`)은 조회 후 거부했다. 정상 건당
  두 blob을 읽는 Git 배치 호출은 두 방식 모두 한 번이었다.
- Git 조회 전 직접 조회 패킷은 **1,071–1,117바이트**, USL compact 패킷은 **12,917–13,093바이트**였다.
  같은 검증 답변은 **1,447–1,492바이트**였다. 공통 8 KiB 한도에서 직접 조회는 4건 모두
  통과했고 USL은 4건 모두 원문 조회 전에 `PACKET_LIMIT`으로 거부했다. 공통 16 KiB에서 정상
  4건의 비교를 마쳤다. 역할 사례의 compact 패킷에서는 `meanings` 값이 6,853바이트,
  `links`가 2,214바이트, `routes`가 1,397바이트, `paths`가 828바이트였다.

| 단계별 지연(ms), p50 / p95 | 직접 조회 | USL |
|---|---:|---:|
| 요청마다 준비 · 경로와 패킷 | 0.356 / 0.660 | 7.898 / 16.069 |
| 요청마다 준비 · Git 검증 포함 | 4.670 / 5.929 | 12.591 / 21.421 |
| 동일 스냅샷의 준비를 재사용 · 경로와 패킷 | 0.018 / 0.025 | 1.582 / 2.327 |
| 동일 스냅샷의 준비를 재사용 · Git 검증 포함 | 4.252 / 5.040 | 6.185 / 7.462 |

반복마다 두 방식의 실행 순서를 바꿨으며, 각 방식·준비 조건마다 정상 4건을 10회씩 측정했다.
로컬 파일·역할·판본 검증이 이 실험의 범위다. 운영 KG 왕복 시간, 모델 정답률과 모델 비용은
미측정이다. 다음 비교에서는 역할·판본 참조를 유지하는 좁은 문맥 패킷을 같은 8 KiB 조건에서 검증한다.

## 2026-11-29 Node 24·Lean·독립 SHACL 재검증

- `781cf89` Linux/Node 24.20.0에서 전체 `test/*.test.ts` **1,161개 통과**, 실패·건너뜀 0.
  관리형 실행 `a98e0fc665644ba791f8999b669a4c5a`의 테스트 시간은 262.15초다.
- Lean 4.33.1(NFS toolchain)은 전체 회귀와 겹친 첫 실행에서 빌드 성공, 통합 2개 통과,
  내보내기 2개가 30초에 시간 초과했다. 전체 회귀 종료 후 직접 `ProofAudit.lean`은 3.36초에
  종료했고, 이어 `npm run test:lean` 단독 실행은 **4개 전부 통과**했다. 검사에는 공개 정리 54개와
  TypeScript 대조 444건이 포함됐다. 두 실행의 부하 조건 차이는 확인했으며 지연 원인은 미확정이다.
- 기존 CLI의 선언 JSON-LD와 규칙 정책 RDF에 같은 shape를 적용해 [pySHACL](https://github.com/RDFLib/pySHACL)
  0.40.1과 [shacl-engine](https://github.com/rdf-ext/shacl-engine) 1.1.3(SPARQL 플러그인 포함)을
  대조했다. 두 엔진 모두 **11개 같은 판정**이었다. 선언·정책 원본과 다른 종류의 ID 공유는 통과했다.
  같은 종류의 Resource·Meaning·Link ID 중복, SPARQL 중복 역할, 빠진 meaning, 정책 scope 누락,
  정책 scope와 type 동시 누락, 필수 규칙을 WARN으로 바꾼 8개는 거부했다.
- `node --import tsx examples/context-budget.ts`에서 일반 맥락 2,831바이트, 첫 FULL 2,316바이트,
  같은 digest의 재전송 238바이트를 재현했다. `scripts/context-remediation.ts demo`의 같은 탐색
  예산에서 대상 우선 탐색도 재현했다. 수치의 단위는 합성 예제의 직렬화 바이트다.

## 2026-11-28 규칙·RDF 반례 수정과 Linux 검증

- `622ca08`에서 권고 규칙 감점의 작은 양수, 타입을 지운 정책의 필수 속성, 같은 종류의
  RDF 선언 ID 충돌을 수정했다. `Number.MIN_VALUE`와 보통 가중치를 함께 쓴 반례를 포함한다.
  규칙·웨이트 집중 시험 26개, 선언 RDF 음성 사례 5개, 정책 RDF 음성 사례 10개가 통과했다.
- `f684374`에서 `PINNED_FILES` 복원 후 실제 경로·해시와 그래프 ID·역할 순서·메타데이터·출처를
  대조하고, Linux·macOS·Windows consumer의 CI 행에 Node 24를 추가했다. Linux 이식성 집중
  검사 22개와 후속 진행 기록 검사 83개가 통과했다. macOS·Windows와 독립 실기기 실행은 미실행이다.
- `d3bf701`에서 CP20 suite 9개, 시험 **229개**, 공학 반례 25개가 통과했다. 74개 판정은
  범위 한정 30, 위임 fixture 7, 미지원 3, 미확립 34다. 작업트리 감사 51개, 매니페스트
  계약 12개, Native 구현 162개도 실행 결과로 갱신했다.
- 별도 **W3C SHACL 공식 6개**는 USL RDFLib 어댑터와 메모리 owner를 통해 실행했다.
  W3C의 공유 blank-node 경로 정규화 규칙을 적용한 뒤 대상 선택 3개, 경로 2개,
  qualified cardinality 1개의 보고서가 기대 그래프와 동형이었다. 테스트 원천 판본은
  `b59a977a336fd7e99a1312318923fc2ceaca7ba8`이며 `targetSubjectsOf-001/002`,
  `multipleTargets-001`, `path-complex-002`, `path-inverse-001`, `qualifiedValueShape-001`을
  사용했다. [공식 SHACL 테스트와 비교 절차](https://w3c.github.io/data-shapes/data-shapes-test-suite/).
- `d868681`에서 **Linux Node 22.23.4 전체 1,161개 통과, 실패·건너뜀 0**을 기록했다.
  Node 22·24 설치 패키지 검사도 통과했다. 앞선 Node 24.20.0 전체 실행(`d3bf701`)은 1,160개
  통과, Native 증거 해시 불일치 1개 실패였다. Native 기록을 직접 재실행해 교체했고, 새 기록을
  읽는 Native 투영 검사 3개가 Node 24에서 통과했다. Node 24 전체 재실행 결과는 앞선 판본의 수치로 남긴다.
- 관리형 검사 중 NFS의 Git 소유권, 미캐시 npm tarball, 64 MiB 임시 공간 한도 때문에 종료된
  실행은 성공 수에 포함하지 않았다. Git fixture를 관리형 메모리 임시 공간에 두고, lockfile
  tarball을 캐시한 뒤 설치 패키지는 별도 로컬 임시 공간에서 실행했다. Node 24 전체 로그와
  Node 22 성공 로그의 관리형 실행 ID는 각각 `2d74736e509441309e4ef8ff3dcdb0fa`,
  `eec6020a4d34405d850be6efa2077935`다.

## 2026-11-11 미확인 항목 확인 — Node 22, DCAT/DQV 원문, catalog 정정

- **Node 22:** 공식 v22.23.4 배포본을 SHASUMS256으로 검증해 scratchpad에 받고 `9bad85d`에서 전체
  회귀를 실행했다. **1,141개 전부 PASS**(5분 15초). Node 24 결과와 같은 commit이다.
- **DCAT:** 공식 `dcat3.ttl`(sha256 앞자리 `d1624d3b`)을 RDFLib로 파싱해 distribution·accessURL·
  downloadURL·dataset·byteSize의 type/domain/range를 확인했다. 구현 가정과 일치한다.
- **DQV:** Note 전문을 읽은 결과 **이전 판단 두 가지가 틀렸다.** 4.1절은 isMeasurementOf ≥1,
  computedOn =1, value =1을 명시한다(“제약 없음”이 아님). 또 Note 6.3절 예시(boolean 값, 단위 없음)가
  기존 검사에서 UNIT 위반이었다. 위반마다 `DQV_STATED_CARDINALITY`/`USL_LOCAL_RULE` 근거를 붙이고 단위
  요구를 숫자 값으로 한정했으며 6.3 예시를 회귀 시험으로 넣었다. 단위를 다시 무조건 요구하면 그
  시험이 실패함을 확인 후 원복했다. adapter 21 PASS.
- **registry revision 11:** 틀린 서술이 들어간 catalog v2를 정정한 v3를 추가했다(기존 v2 보존).
  CP19 registry 시험은 자기 기록의 v2를 보도록 고쳤다. registry 관련 **42 PASS**.
- **판정 재실행:** 합계 변화 없음(30/7/0/3/34). 미확립 34개 중 기술 33개는 연결 control 반례가
  모두 PASS이고, 그 기술 형식을 처리하는 USL 함수가 없어 구현으로 세지 않는다.
- **확인 불가:** macOS/Windows는 이 기기와 현재 CI(ubuntu만)로 실행할 수 없다. `master`는 origin보다
  140여 commit 앞서 있고 push는 하지 않았다.

## 2026-11-11 CP20 둘째 단위 — HOLD 3건 해소

미구현이던 `check:jsonld-export`·`check:prov`·`check:practice`를 [실행 가능한 시험](../test/standard-declaration-checks.test.ts)
3개로 만들었다. JSON-LD는 USL이 아닌 RDFLib로 독립 파싱한다. 각 시험에 위조 export·위조 receipt 같은
known-wrong 대조가 있고, 소스를 고의로 세 가지로 깨면(링크 status 변경, 출처 activity 날조, FAIL 무시)
모두 검출됨을 확인 후 원복했다. registry revision 9→10에서 세 항목 v2의 suite를 이 파일로 바꿨다.
이전 registry 시험 2개가 "해당 항목은 v1에 머문다"를 가정해 실패했고, 원래 의도(CP10이 선언 wrapper를
흡수하지 않음, CP09 손실 digest는 활성 버전 기준)를 검사하도록 고쳤다. registry 관련 **40 PASS**.
74개 판정 재실행(3분 27초, suite 9개 228 PASS): 범위 한정 PASS 30, 위임 7, **HOLD 0**, 미지원 3,
미확립 34. 독립 적합성은 여전히 모든 항목 NOT_ESTABLISHED. 이후 `dd06ab6`에서 Node 24.20.0 전체 회귀 **1,141개 전부 PASS**(실패·skip·취소 0, 3분 48초). Node 22는 실행하지 않았다.

## 2026-11-11 작업 기록 마감

사용자의 마무리 요청에 따라 기능 구현을 추가하지 않고 기존 development-lineage catalog에
CP04·CP08–14·CP18/19/20, 국소 검증 규칙과 loop-guide의 주요 commit·source·package 관계를
연결했다. 현재 내용 판정의 cutoff는 `4ca0aff`이며, 병행 세션의 이후 작업은 이 마감 판정에
자동 포함하지 않는다. 원래 PLANNED/NOT_RUN 계획과 실패·미지원 기록은 보존한다.

CP20 기록의 74개 판정은 bounded PASS 27 / fixture 위임 PASS 7 / HOLD 3 /
미지원 3 / 미확립 34다. repository suite 225 PASS를 모든 표준의 독립 적합성으로
승격하지 않았다. 전체 회귀의 1개 실패와 그 뒤 native 162·공학 25 PASS도 별도다.
CP06/07 실제 OS·기기, CP21 실제 outcome, CP22 owner 승인 등 외부 조건을 남겼다.
이 마감은 **기록의 정리 완료**이며 USL 전체 요구사항 완료 선언이 아니다.

최종 기록은 [개발 이력](../docs/DEVELOPMENT_LINEAGE.md)의 마감 요약과
[catalog](../research/development-lineage/catalog.json)에 있다. 재생성 graph·JSON-LD·binding은
기존 ignore/digest-lock 정책을 유지한다. 이 세션의 구현 루프는 여기서 종료한다.


## 2026-11-11 CP20 첫 단위 — 74개 항목의 실행 기반 판정

engineering control 반례 25개를 현재 소스에서 다시 실행해 전부 PASS였고(stale receipt 갱신),
`scripts/validate-standard-profiles.ts`로 registry suite 파일 8개를 실행했다(3분 28초, 합계
225 PASS / 0 FAIL). 74개 판정: 범위 한정 PASS 27, 위임 fixture PASS 7,
HOLD 3, 미지원 3, 미확립 34. HOLD는 JSON-LD 선언 export·PROV-O·그래프 실무 항목으로, 구현으로
선언돼 있으나 연결된 `check:*`가 실행 가능한 검사로 존재하지 않는다. 독립 적합성은 모든 항목
NOT_ESTABLISHED다. 판정 규칙 반례 시험 4개 PASS, `tsc --noEmit` 오류 없음.
남음: HOLD 3건의 실제 검사 연결, 항목별 공식 suite 근거(CP20-1의 나머지), Node 22.

## 2026-11-11 CP19 통합 시점 — 전체 회귀와 native 근거 재실행

`38002ed`에서 Node 24.20.0 전체 회귀(직접 실행 3분 51초): **1,132개 중 1,131 PASS / 1 FAIL**.
실패는 이전과 같은 native 근거의 stale `package.json` pin 하나였다. CP19 export가 정리된 통합
시점이므로 기록된 명령(19개 test 파일)을 실제로 다시 실행했고 **162 PASS / 0 FAIL**(74.6초)이었다.
그 TAP과 현재 110개 pin으로 native implementation 기록을 갱신했다. projection `--check`,
독립 RDF/SHACL 검증, 해당 Node 시험 3개가 PASS다. pin만 고쳐 쓰지 않았다.
같은 `package.json`을 pin하는 development·worktree·engineering·portable 묶음은 이번 회귀에서
실패하지 않았고 갱신하지 않았다. Node 22, 설치 gate 재실행, 다른 OS는 하지 않았다.

## 2026-11-11 루프 계속 — CP19 catalog 계약과 tabular·LDP 결정 기록

사용자가 권장 방향(직접 구현 대신 위임·미지원 명시)을 승인했다. `validateDatasetDescriptions`
(DCAT distribution 위치·귀속, VoID 수치)를 추가했다. DCAT 3은 cardinality 제약이 없다고 명시하고
VoID는 Note이므로 USL 로컬 계약으로 표시한다. DCAT 속성 5개 중 4개의 domain/range는 ontology
파일의 요약 읽기에 근거하며 verbatim 확인은 accessURL뿐이다.

registry revision 8→9: catalog v2 IMPLEMENTED_BOUNDED, tabular·RML·LDP v2는 결정 사유를 적고
미지원 유지. 등록된 엔진이 없어 `DELEGATED_OWNER_RUNTIME`으로 선언하지 않았다(권장안의 "위임 선언"을
이 점에서 조정). 새 registry 4개 포함 관련 **23 PASS**, adapter 새 4개 포함 8 PASS, `tsc --noEmit`
오류 없음. USL manifest·weight를 이 어휘로 실제 mapping하는 기능은 여전히 없다.

## 2026-11-11 루프 계속 — CP19 품질 측정값 내보내기 계약

`validateQualityMeasurements`를 추가했다. DQV 원문(W3C Note 2016-12-15)을 읽은 결과 cardinality
제약이 없어, 표준 적합성이 아닌 **USL 로컬 내보내기 계약**으로 구현하고 결과에 그렇게 표시한다.
metric·대상·literal 값 각 1개, 단위, 출처 연결이 없으면 위반이다(check:catalog의 반례).
DQV 원문은 앞 약 35%만 직접 읽었고 6.3절(개별 측정값의 출처)은 읽지 못했다.
새 4개 포함 SKOS 관계·측정 **9 PASS**, `tsc --noEmit` 오류 없음. DCAT·VoID와 catalog registry
선언, 전체 회귀는 하지 않았다.

## 2026-11-11 루프 계속 — registry의 SKOS v2 선언

`assessment:skos`를 UNSUPPORTED v1에서 IMPLEMENTED_BOUNDED v2로 선언했다(registry revision 7→8,
정의 99→100, active 74 유지). source commit `bf6a6cc`의 validator closure와 fixture를 pin했다.
기존 99개 정의 보존·이전 계획 재생·덮어쓰기 거부·범위 밖 요청 HOLD를 확인하는 새 3개 포함
registry 관련 **34 PASS**(Node 24), `tsc --noEmit` PASS. `technology:S12`는 변경하지 않았다.
전체 회귀는 다시 실행하지 않았다. 기존 native 근거의 stale `package.json` pin도 그대로다.

## 2026-11-11 루프 재개 — CP18 통합 gate와 CP19 SKOS 관계 단위

2026-11-09 루프 계약(구현→집중 검증→수정→커밋, 같은 가설 무진전 3회면 중단)을 이어갔다.
이번 실행 한도는 작업 단위 3개였고 2개를 수행했다. 검사는 관리형 runner가 아닌 직접 실행
(단일 프로세스, heap 1 GiB)이며 가용 메모리 36 GiB였다.

- **CP18 통합 gate:** `29b16c4` 소스에서 `npm run build` PASS, `test:package-bin`
  (tarball 설치 후 CLI·모든 SDK export·MCP) **1 PASS**. `b0b6ff3`에서 미시작이던 검사다.
- **CP19 `validateSkosRelations`:** S9·S27·S37·S46을 한 그래프에서 검사한다
  ([범위](../docs/STANDARD_PROFILE_ADAPTERS.md)). SKOS Reference S1–S46 원문을 읽고 기대값을
  먼저 작성했다. 새 5개 포함 관련 **12 PASS**, `tsc --noEmit` PASS. `narrowMatch` 역방향을
  고의로 깨면 1 FAIL로 검출됨을 확인하고 원복했다.
- **전체 회귀(`77e14da`, Node 24.20.0, 직접 실행 3분 42초):** **1,117개 중 1,116 PASS / 1 FAIL**.
  실패는 `native implementation projection pins ...` 하나이며 원인은 기록된 110개 pin 중
  `package.json`의 byte 불일치다. `14bcdcb`의 export 추가부터 stale였고 동작 회귀가 아니다.
  pin을 고쳐 쓰지 않았으며 native 근거 재실행은 CP19 export가 정리되는 통합 시점으로 남긴다.
  Node 22는 실행하지 않았다.
- **미실행·남음:** profile registry의 SKOS v2 선언(현재 v1 UNSUPPORTED 그대로),
  errata 검토, CP19의 DCAT/DQV/VoID·CSVW/R2RML/RML·LDP, CP20.
- **외부 조건으로 차단:** CP06(macOS/Windows), CP07(독립 기기), CP21(실제 outcome),
  CP22(owner 적용 승인). 이 루프로 진행할 수 없다.

## 2026-11-11 `b0b6ff3` 수정의 반례 검증과 EXISTS 후속 수정

`b0b6ff3`의 P1/P2 수정을 worker 직접 호출 30개 반례로 다시 공격했다. 29개는 통과했고
**EXISTS/NOT EXISTS 안의 `"a"^^xsd:string`만 여전히 불일치**했다. RDFLib가 번역된
EXISTS 패턴을 dict 항목이 아닌 인스턴스 속성으로 보관해 `rewrite`가 지나쳤다.
`DELETE { ?s ?p ?o } WHERE { ... FILTER NOT EXISTS { ?s <urn:p> "a"^^xsd:string } }`가
보존해야 할 quad를 삭제하는 실제 데이터 손실 경로였다. 속성도 재작성하도록 고쳤다.

새 회귀 시험은 수정 전 FAIL, 수정 후 PASS. Node 24에서 backend+contract 두 suite
**34 PASS / 0 FAIL**(P4 `maxReconciliations` 계약 시험 포함, `b0b6ff3`에서 미시작이던 검사),
profile registry 관련 16 PASS, `tsc --noEmit` PASS. build·설치 gate·전체 회귀·독립 엔진
대조는 실행하지 않았다. [결함 그래프](../research/graph-engine-adapter/defect-graph.json)의
상태를 갱신했다(P1/P2/P4 FIXED, P6 일부, P3/P5 OPEN).

## 2026-11-11 국소 루프 재개 — SKOS 평가·RDF term 결함 수정

`d99470a`의 후속 검토를 보존하며 재개했다. `loop-guide select --intent evaluate`로
선택한 실제 `loop-eval` CLI를 사용했다. 관리형 `c43edb333ba2443f9f56d283094e92f9`에서
SKOS 7사례 PASS, 변경 파일 strict 타입 검사 PASS, echo 정상 PASS와 고의 오답/false-oracle의
예상 exit 100을 확인했다. 평가 도구가 틀린 기대값을 거부했으며 모델/API 추론은 없었다.
이로써 11월 10일 memory-reserve 때문에 NOT_RUN이던 이 국소 평가를 실제로 완료했다.

P1/P2와 관련된 네 반례는 수정 전 `6680deacb6854ce9a252290073d9ca6a`에서 **0 PASS / 4 FAIL**.
단순/명시 xsd:string 매칭, INSERT/DELETE 집합 의미, source blank-node 포획, 금지된 DELETE
blank template를 실제 owner fixture로 확인했다. 이후 입력·번역 algebra·표현식 결과의
문자열 표기를 일치시키는 worker 내부 processor와 INSERT DATA의 operation별 fresh node,
DELETE blank template 거부를 구현했다. pySHACL 내부 질의에도 같은 표현을 적용한다.
전역 설치/공유 프로세스는 변경하지 않았다.

수정 후 `08b29cfc6f0749b8bb6abe0ee9c7a876`에서 Node 24의 관련 backend **17 PASS**와
변경 소스 strict 타입 검사가 통과했다. 새 5개 검사는 동일 backend를 다시 실행한 결과가
아닌 명세 기반 고정 기대값을 사용한다(P6의 해당 공백 보완). 숫자 lexical `01`,
그래프 역할·기존 source scope, SHACL SPARQL, owner CAS·권한·자원 경계도 함께 확인했다.
독립 엔진 전체 대조나 전체 SPARQL 적합성은 이 결과의 범위가 아니다.

P4는 `0f7a6ed4122c4f2ca32a51e8bfe122a6`에서 실제 lost-reply commit 뒤 조회가
LIFETIME_BUDGET으로 막히는 **1 FAIL**로 재현했다. 별도 `maxReconciliations`(기본 4,
0–32)와 누계 표시를 추가했으며 기존 실행 예산은 복구하지 않는다. 거부된 조회도 예산을
소모한다. 다만 수정 후 검사/빌드 요청 `e3c67c888e45470d807e293ac15aef41`,
`b05d0de6ccc1484b8a6723622fb8e3ee`는 각각 60초 admission 대기 뒤 exit 125,
**명령 미시작**이었다. 중간에 admission 가능 관측을 확인하고 한 번 더 시도했으나
원자 예약은 확보하지 못했다. 두 번의 무진전 뒤 이 단계 재시도를 멈췄다.
따라서 P4 변경 뒤 계약 회귀·타입 검사·배포 build는 **검증 대기**이며 P4 수정 완료로
집계하지 않는다. 통과한 17개는 P4 변경 전 backend 소스 경계의 결과다.

P3의 CPU import 비용은 계속 실제 사용량에 포함한다. 낮은 budget의 CPU_LIMIT을
성공으로 바꾸려고 최소 한도를 올리거나 import 비용을 숨기지 않았다. P5는 현재
COMMITTED가 owner의 제안 수락을 뜻하며 content 변경 자체를 보증하지 않는다는 계약을
명시했다. no-op의 revision/audit 정책은 owner에 남겨 동작을 조용히 바꾸지 않았다.
전체 Node matrix·설치 gate·다른 receipt/projection·profile migration은 실행하지 않았다.
배포본/현재 profile pin 갱신과 기존 미완료 항목도 별도다.


## 2026-11-10 CP18/CP19/loop-guide 적대적 검토와 결함 그래프

사용자 요청으로 `7971f71`의 그래프 엔진·SKOS adapter·loop-guide를 반례로 검토했다.
결함·근거·해결 후보는 [결함 그래프](../research/graph-engine-adapter/defect-graph.json)에
있다(문제 6, 후보 9, 외부 출처 10). 판정과 후보는 SECONDARY_AI이며 결정이 아니다.

- **재현(실제 RDFLib 7.6.0 worker와 adapter 경로):** P1 `xsd:string` 리터럴이 질의의
  `"a"`와 매칭되지 않아 ASK false·SELECT 0행, `DELETE DATA`가 삭제 없이 `COMMITTED`,
  기존 값 `INSERT DATA`는 중복 quad로 HOLD. P2 `INSERT DATA { _:source_0 ... }`가 기존
  blank node에 붙어 커밋됨. P3 `maxCpuMs: 400`의 단순 ASK가 `CPU_LIMIT`. P5 무변화 제안 커밋.
- **코드 읽기만:** P4 예산 소진 뒤 reconcile 불가, P6 같은 백엔드를 정답으로 쓰는 시험.
- **깨지지 않음:** `FROM <g>` 범위, 대문자 언어 태그 거부, SKOS S13/S14 반례,
  loop-guide 선택 범위. CP19 Node 시험 7/7, loop-guide 단위 5/5와 `check` PASS.
- **미실행:** `loop-eval` 평가와 음성 대조, strict 타입 검사, 전체 회귀, 설치 gate,
  profile registry 검토. 수정은 아직 하지 않았다.

P1의 decode 한쪽만 고치면 `"a"^^xsd:string` 질의가 반대로 실패하는 것을 확인했다.
공유 KG는 DB 연결 거부로 조회·게시하지 못해 로컬 그래프만 만들었다. 그래프는
`usl adapt --format resource-graph`로 검증했다. probe 스크립트는 커밋하지 않았다.

## 2026-11-10 루프 CLI 사용 상황의 그래프 조회 도구

`loop-guide`를 현재 사용자 CLI로 연결했다. [사용법](../docs/LOOP_TOOL_GUIDE.md)의
list/show/select/graph/check가 기존 HOW_TO_LOOP_ENGINEERING의 고정 Tool·Step·Command·
Owner·Source·Evidence를 읽는다. [선택 catalog](../connections/loop-tools/catalog.json)는
이 CLI가 상황·입출력·준비·예산을 판단하기 위해 소비하는 작은 적용안이며 원 자료의
새 정본이 아니다. 원본 4개 파일 hash가 달라지면 자동 보정 없이 HOLD다.
개인 source root·launcher 경로는 로컬에만 두고 원 설치·공유 서비스는 수정하지 않았다.

국소 반례 5개 PASS, 다른 cwd의 실제 launcher 조회 PASS. 세 도구의 JSON-LD를 RDFLib로
읽어 원 owner graph의 선택 triple **95/108/129개**와 각각 정확히 대조했고, 원 owner
`ontology/howto.shapes.ttl`로 모두 CONFORMS였다. owner 관계 제거 반례는 거부됐다.
초기 SHACL 명령은 파일명을 `howto.shacl.ttl`로 잘못 지정해 실패했으며 실제 경로로
수정한 위 결과와 구분한다. 현재 model/API 실행은 하지 않았다.

라우팅은 새 `loop-tools` task일 때만 사용 안내를 선택하며, 일반 `loop`와 docs-only는
선택하지 않는 3개 조건을 확인했다. Codex MCP에서 선택된 안내를 실제로 끝까지 읽었다.
전체 TS 회귀·설치 gate·다른 receipt/projection 갱신은 실행하지 않았다. 기존 CP19 SKOS
구현의 평가 대기와 CP18 설치 검사의 미완료 상태는 이 읽기 도구 결과로 바꾸지 않는다.


## 2026-11-10 실제 loop CLI 연결과 CP19 첫 구현 단위

사용자의 실제 루프 도구 사용 요청에 따라 현재 설치를 확인했다. `loop-tools doctor`와
실행 help/version에서 mini-SWE-agent 2.4.6, Aider 0.86.2, promptfoo 0.124.1이 동작했다.
현재 MCP 목록에는 별도 loop 도구가 없지만 `loop-mini`/`loop-aider`/`loop-eval` CLI는
연결돼 있다. 이전 작업에서는 스킬 절차를 적용했으며 이 CLI들을 호출하지 않았다.
모델 추론 준비나 유료 계정 상태는 이 설치 확인으로 증명되지 않는다. 기존 자동 goal의
`usageLimited` 상태와 CLI 설치를 구별하며 API key/유료 provider로 우회하지 않았다.

CP19의 [첫 adapter](../src/addons/standard-profile-adapters.ts)는 한 그래프의
언어 태그 있는 SKOS 라벨에 S13/S14를 적용한다. named graph·blank scope·언어 변형을
합치지 않고, 입력/위반 수 한도와 미지원 라벨을 구별한다. 모든 SKOS 조건이나 CP19
완료를 주장하지 않는다. [사용법](../docs/STANDARD_PROFILE_ADAPTERS.md)에 범위를 적었다.

`loop-eval`의 [local provider](../test/fixtures/standard-profile-adapters/provider.cjs)를
실제 SDK에 연결했다. 모델 호출 없이 고정 7사례와 false-oracle 음성 대조를 수행하도록
구성했다. CI의 Node 진입점도 같은 7사례를 읽으며 별도 정답을 중복 작성하지 않았다. 실행 계획은 echo 정상/오류 확인 → 변경 소스 strict 타입 검사 → SDK 사례 →
틀린 기대값의 실패 확인이며, 동시성 1·전체 실행 240초·각 subprocess 60초 이내다.

관리형 요청 `f38c1b05952e42608c98689a7d053f67`은 memory-reserve 상태에서 180초 대기
후 exit 125로 거부됐다. **평가 명령은 시작되지 않았다.** 따라서 echo/SDK/음성 대조·
타입 검사·build는 NOT_RUN이며 새 구현은 검증 대기다. 후속 관측도 가용 메모리 약
9.0 GB로 기존 admission 기준 12 GiB 미만이었다. 같은 조건에서 재시도하거나 다른
label·큰 한도로 우회하지 않았다. docs/diff 검사만 PASS다. 전체 회귀·다른 기록 묶음·
profile registry 갱신은 이번 단위에서 실행하지 않았다.

재개는 자원 admission 조건이 바뀐 뒤 기존 국소 evaluator를 실행하고 실제 결과로
계속/수정/중단을 정하는 것이다. 도구 설치, provider 연결 코드, 실제 평가 완료는 별도다.


## 2026-11-10 국소 활성화와 검증 범위 적대적 검토

사용자의 검증 과잉 지적에 따라 **현재 에이전트의 규칙 선택·검사 실행 루프**를 검토했다.
제품 하네스의 activation 기능 전체를 검사했다는 뜻은 아니다. 1,097개는 기존 1,067개에
CP18/registry 30개를 더한 전체 회귀 수다. 이 수량만으로 국소 활성화 결함이 증명되지는 않는다.

| 판정 | 관측 근거와 조치 |
|---|---|
| P1 · 공통 manifest pin이 검사 범위를 확대 | `7e2286d`→`03158c5`에서 native(110 pins), development(82), worktree(69), engineering(55), portable(15)의 변경된 실행 source pin은 모두 `package.json` 하나였다. 바뀐 항목은 exports/build script이며 dependencies·lockfile은 그대로다. 기존 기록기는 이를 stale로 거부한다. 그 상태를 즉시 해소하려고 다섯 묶음을 재실행한 것은 에이전트의 과도한 통합 선택이다. pin을 조작하지 않고 해당 통합 시점까지 stale로 분리해야 한다. |
| P1 · 전체 회귀 선택에 변경 영향 조건이 없음 | 실제 호출한 로컬 full runner는 `test/*.test.ts` 전체를 열거한다(관리형 `5c1f5e5a109044088a3e62b20a66555c`의 보존된 runner.py). CI의 전체 검사는 의도된 것이지만 이를 국소 수정마다 선택할 근거가 되지는 않는다. 규칙/소스 closure와 실제 검사 선택은 별개이며, 제가 범위 확장을 결정했다. |
| P2 · 재시도 근거가 관측한 원인과 맞지 않음 | 설치 gate의 관측은 bulk 파일 집계 ENTRY_CHURN·pause였다. 32개 npm cache key 존재는 이 문제의 해결 근거가 아니다. offline 재시도 `d15f39768c1c4c5681376e64023b21ab`도 집계 중 사라진 dependency 파일로 `du` exit 1, runner exit 125로 중단됐다. 새 제품 실패로 집계하거나 추가 회귀를 실행하지 않는다. 설치 gate는 미완료다. |
| 비결함 · 라우터의 작업별 분기 | 수정 전 docs-only/local-code는 각 4개 source, harness+loop 검토는 6개 source를 선택했다. docs-only에 harness/loop 규칙이 자동 활성화되지는 않았다. 이전 phase의 task/path를 누적한 호출자 판단과 실제 규칙 준수가 문제이며 라우터 고장으로 단정하지 않는다. |

[OWNER의 검사 선택 절](../docs/agent-rules/OWNER.md#local-verification-selection)을
[task:test 경로](../docs/agent-rules/routes.json)에만 연결했다. 현재 작업 단위의 task/path를
다시 계산하고, 기본은 관련 경계·한 runtime 검사이며 추가 suite/runtime에는 영향 근거가
필요하다. 전체 matrix·종속 기록/graph 갱신은 CI/release 또는 근거 있는 통합 시점에 묶는다.
기존 CI, 테스트/assertion, owner 권한, shared runner 한도와 과거 증거는 변경하지 않았다.

이 변경의 검증은 **라우팅 선택 7개, 비선택 source 읽기 거부, 잘못된 source hash 거부,
CLI fallback 일치**로 한정했다. 현재 Codex MCP에서 새 source의 실제 read가 complete=true였고,
문서 링크·diff 검사도 PASS했다. 별도 모델 호출이나 전체 TS 회귀는 수행하지 않았다.
이는 규칙 선택/읽기와 이번 작업의 범위 축소 근거이며, 미래 에이전트 준수나 비용 개선의
독립 실측 증거는 아니다. 전체 projection의 재수집도 다음 필요한 통합 시점으로 미뤘다.

사용자 지적 전에 완료된 고정 후보 `03158c58e7dd8fbfa903893bc1d846e65c52bb8d`의 검증은
보존한다: Node 22/24 각각 **1,097 PASS**, 실패·skip·cancel 0, 132개 test 파일.
관리형 `5c1f5e5a109044088a3e62b20a66555c`는 현재 source·RDF 반례 29개·기존 기록 검사까지
9단계 PASS였다. 이후 local-rule/doc 변경을 이유로 이 전체 검사를 반복하지 않는다.


## 2026-11-09 미완료 작업 루프 — 진행 기록

사용자 요청에 따라 현행 작업 ID의 수용조건을 유지하며 **구현 → 집중 검증 → 수정 →
커밋 → 다음 의존 작업**으로 진행한다. 단위별 무거운 검증은 최대 1,200초·동시 job 1개,
scratch 1 GiB 이내의 관리형 runner를 사용한다. 같은 가설에서 새 근거 없는 실패가
3회 누적되면 방법을 바꾸거나 해당 의존성을 차단으로 남긴다. 재시도·새 하위 작업으로
누계 비용을 초기화하지 않는다. 전체 미완료 0개나 학습 효능은 아직 주장하지 않는다.

| 작업 | 현재 관측 |
|---|---|
| CP03 coordinated-export | 구현·집중 검사 PASS. dirty 원본의 변경 없이 history+state package를 생성하고 SHA-1/SHA-256 원본 삭제 후 staged/working/선택 untracked를 복원했다. HEAD·ref·index·working 변경 및 한도 초과는 게시 전에 거부한다. |
| CP03 state-cli | `usl/git-state` SDK와 `usl-git-state export/verify/import` bin 구현. 실제 tarball 설치 후 원래 checkout 밖에서 export→원본 삭제→verify→import와 기존 목적지 거부까지 PASS. |
| binding-registration / P04 | 로컬 owner registry의 기존 profile CAS에 복원·정확한 binding 선택·전체 restore 재검사를 연결했다. stale owner/state/handle·선택하지 않은 mapping 변경·정책 제거·늦은 활성화는 HOLD/CONFLICT다. 불명 CAS는 재시도하지 않고 복원 파일을 보존한다. |
| snapshot-crash / CP05의 로컬 범위 | 실제 Linux 협력 file-lock owner와 Git capture journal 구현. 중단 전후의 부분 결과·자식 생존·게시 응답 유실을 구분하며, retry 예산을 유지하고 미확인 게시를 자동 재실행하지 않는다. 실제 DB/FS snapshot owner 및 전원 차단 인수는 아직 별도다. |
| CP04 객체 이력 하위 범위 | 명시한 object store로 alternates·shallow/partial prerequisites를 수집하고 원본 삭제 후 독립 bare 복원을 구현했다. Node 22/24 각각 집중 13 PASS. LFS 실제 payload·재귀 submodule·dirty/sparse 통합은 아직 별도다. |
| CP04 재귀·LFS 패키지 | 명시적 repository binding으로 재귀 이력과 실제 LFS bytes를 묶었다. 관리형 admission이 열린 뒤 Git fixture 13개가 Node 22/24 각각 PASS했다. 타입·declaration도 PASS. dirty/sparse 통합은 별도다. |
| CP04 선택 workspace | 재귀 dirty·여러 worktree·sparse/split index·충돌/resolve-undo·symlink·LFS의 선택 상태를 독립 복원하는 별도 profile 구현. 새 31개와 기존 33개를 합쳐 Node 22/24 각각 64 PASS, 실제 설치 CLI/SDK gate PASS. 원자 snapshot·stash/reflog·진행 중 명령 재개·새 native owner 활성화는 별도다. |
| P07 GitHub adapter | 독립 adapter의 mock 경계 18개에 profile/dispatch/agent 연결 14개를 추가했다. Node 22/24 각각 native 묶음 131개와 실제 공개 API/profile 검사 3개 PASS. SDK 설치와 현재 native projection 연결도 PASS. private/Enterprise·운영 owner 인수는 별도다. |
| CP09 표준 profile registry | 기존 74개 ID/원문과 CP08·CP10·CP11 이력을 보존하고 CP18 owner-runtime 7개 v2를 추가했다. revision 7에 정의 99개·active ID 74개다. 별도 runtime 위임 분류·이력/blob 재생·변경 파일 strict 타입 검사와 Node 22/24 각각 통합 registry 31개가 PASS했다. 선언은 실행/권한이 아니며 설치 timeout도 보존한다. |
| CP08 fragment | 독립 source/revision/byte pin과 exact/prefix/suffix, code-point/grapheme 경계 기반 검색·명시적 읽기 구현. 수정 후 Node 22/24 각각 관련 51 PASS와 설치 gate PASS. annotation/S37 v1·v2를 보존하고 실제 시간 상한을 보완한 v3를 선택했다. 불완전 검색은 HOLD이며 자동 alias/owner 변경은 없다. |
| CP10 실제 domain 교환 | RDF 1.1 네 문법·JSON-LD 1.1 다섯 연산·namespace를 갖는 LPG의 domain 변환 구현. Node 22/24 각각 기능 35 PASS·profile 관련 21 PASS, typecheck/build·실제 설치 gate PASS. 6개 profile v2 연결과 기존 current-source 기록도 갱신했다. 전체 회귀는 고정 후보에서 별도로 검사한다. |
| CP11 canonical digest | raw UTF-8 bytes·기존 contractDigest·RDFC-1.0 dataset digest를 분리하는 SDK 구현. 공식 86개 전체 manifest를 포함한 관련 135개·registry 27개가 Node 22/24 각각 PASS했고 설치 gate·source 연결·새 전체 회귀도 완료했다. 이 결과는 전체 표준/운영 owner 인수 완료가 아니다. |
| CP18 owner graph engine | owner descriptor·snapshot pin·읽기/쓰기 권한·typed result·cache·CAS/UNKNOWN reconciliation SDK와 Linux RDFLib/pySHACL/owlrl backend를 구현했다. 실제 backend 비교와 경계 검사를 진행했으며 아래 실행별 결과를 보존한다. GQL 실제 엔진·전체 표준 적합성·운영 owner 인수는 별도다. |
| CP12 revision DAG | resource/revision/representation 분리, actor incarnation/operation 충돌 보존, 명시적 선택·typed set merge 구현. Node 22/24 각각 21 PASS, 타입·declaration PASS. in-memory 계약이며 실제 장치·durable CAS·peer 인증은 별도다. |
| CP13 retention | Ed25519 peer ack·monotonic 보존 기간·archive read-back·payload GC·epoch 재가입·restore-as-new 구현. CP12/CP13 합계 Node 22/24 각각 47 PASS, 타입·declaration PASS. 실제 장치/production archive/durable owner CAS와 구별한다. |
| CP14 owner reconciliation | 불변 history·versioned owner profile·exact operation/state 대조·query 예약·dry conditional plan과 기존 recovery bridge 구현. Node 22/24 각각 계약 31개, 실제 receipt IO 2개, 실제 managed-run owner 조회 2개 PASS. 실제 business owner 적용·분산 exactly-once는 주장하지 않는다. |
| 최신 전체 회귀 | `03158c58e7dd8fbfa903893bc1d846e65c52bb8d`에서 Node 22/24 각각 **1,097 PASS**. CP18·registry 연결·current-source 갱신을 포함한 고정 후보다. 이후 국소 규칙/doc 변경으로 전체 검사를 다시 수행하지 않았으며, 설치 gate는 별도 미완료다. 이전 1,067/961/921/882개 기준선과 실패는 보존한다. |
| 새 addon SDK | 기존 9개 subpath에 `usl/git-workspace`를 추가했다. Node 22/24 실제 설치 후 공개 경로와 예상 symbol을 import하고 새 CLI schema로 원본 삭제 후 복원했다. |
| 다음 단계 | owner graph-engine adapter(CP18)와 나머지 native/owner 연결을 이어간다. 직접 backend의 준비 관측은 adapter 완료가 아니다. 일반 Annotation·HTML/media selector와 OS/장치·owner 운영 자료 인수는 해당 별도 조건을 확인해야 한다. |

현재 집중 실행은 Node 24.20.0이다. 초기 관련 **13 PASS**, 후속 변경·CLI 경계 **9 PASS**,
타입·빌드·설치 package gate PASS. 13과 9에는 겹치는 검사가 있으므로 합산하지 않는다.
이전 B4의 661 PASS를 새 변경의 전체 회귀로 재사용하지 않는다. 전체 회귀와 변경된
package/코드 pin을 소비하는 기존 산출물 갱신은 다음 통합 검증에 포함한다.
명령은 `node --import tsx --test --test-concurrency=1 test/portable-transfer-git-package.test.ts test/git-state-cli.test.ts`,
`npm run typecheck`, `npm run build`, `npm run test:package-bin`이다.
관리형 실행 ID는 `987667ebfd4e4b3bb4b716c034282e41`, `4d0d5e4df59d4eb785983740694eb1dc`이며
원시 logs는 그 artifact store에 보존했다. 이번 루프는 자동 원격 접근·공유 등록·owner 적용을 허가하지 않는다.

P04 첫 회귀는 21개 중 2개가 `RESTORE_CHANGED_BEFORE_ACTIVATION`으로 실패했다.
재현은 `6d5b8468156c4b019f76748656ed026a`, 이유 진단은 `c5007e9cba214129b9b4ca4e51ce8223`,
파일 차이 확인은 `2295966ac8fc4a25bad7ea560caa066b`에 보존했다. 바뀐 파일은
`repository.git/worktrees/main/index`였다. Git의 기본
[diff.autoRefreshIndex](https://git-scm.com/docs/git-config/2.47.0)는 stat cache를 갱신할 수 있다.
관측 명령에 `-c diff.autoRefreshIndex=false`를 적용해 원인을 수정했으며 전체 restore pin은 유지했다.
수정 후 관련 **41 PASS**, 불명 결과·재실행 거부까지 추가한 최종 집중 **42 PASS**,
타입·빌드·설치 패키지 PASS다. 실행 ID는 `21960b9f983b40a8a3133efcaf31ca59`,
`a0f61d9220f54fd3b13e2a159b12602e`다.

기존 native 구현 묶음과 CP03/P04를 함께 재실행한 **99 PASS**, 구현 그래프 테스트 **3 PASS**,
독립 RDF/SHACL과 부정 변조 **9 PASS**를 현재 native progress에 연결했다. 실행 ID는
`89247e83f07d41fd9a23c78e39bb5c84`다. 원래 native 계획의 PLANNED 원문은 유지하며,
현재 projection은 P04를 포함한 9개 `IMPLEMENTED_BOUNDED`, P07/P11/P12는 PLANNED다.
로컬 전체 회귀·다른 OS·실기기·live owner 적용은 여전히 이 집중 결과와 구별한다.

CP05는 [owner snapshot·복구 계약](../docs/PORTABLE_SNAPSHOT_OWNER.md)으로 구현했다.
`openCooperativeSnapshotOwner`의 실제 Linux flock·협력 writer 배제·revision/generation·
만료·clock regression·명시적 reconciliation과 Git capture의 INTENT/STAGING/READY/
PUBLISHED/COMPLETE 전이를 검사했다. 부모가 죽어도 등록된 CLI/Git 자식이 살아 있으면
상속한 lock이 유지되므로 staging 정리를 거부한다. 종료한 scope에서 늦게 시작하는
subprocess는 재사용된 descriptor를 상속하지 못한다.

실제 `SIGKILL`은 staging, 실제 capture IO, ready, published, complete에 주입했다.
원본 보존·동일 request 재개·입력 충돌·누적 시도/시간 예약·게시 bytes 변조·새 owner lease를
요구하는 명시적 confirm·외부 파일/링크 정리 거부를 확인했다. 기존 `NON_ATOMIC_RECHECKED`는
유지하며, file hash를 원자 snapshot이나 전원 차단 durability의 증명으로 승격하지 않는다.
SQLite·live DB·filesystem snapshot owner의 실제 인수나 교차 OS/장치 완료를 주장하지 않는다.

최종 집중 검사는 Linux Node 24.20.0과 22.23.4에서 각각 **39 PASS**, fail/skip/cancel 0이다.
타입·빌드 PASS. 설치 tarball에서는 capture→원본 제거→inspect/같은 request 재호출 및
게시 산출물 discard 거부가 Node 22/24에서 통과했다. 최종 실행은
`6dc9c78fdfe24a85b4b01e83f78a021a`이며 `node24.log`, `node22.log`, `node22-package.log`에
명령별 원시 결과가 있다. Node 24 설치 검사는 `81fbb002715847d0ad648f5839977eab`다.
초기 owner 5개 검사는 `f0270ee258d04379b892bb58f6e24a16`, 첫 crash 묶음 23개는
`cdd8e14a6c5042c4a142b5f5efe9eb71`, clock 경계 묶음은 `8d5c1dfcc205412288e2fd999700a04d`에
보존했다. 이 묶음들은 겹치므로 합산하지 않는다. 사용한 lock 도구는 util-linux flock 2.41이다.

```sh
node --import tsx --test --test-concurrency=1 test/portable-transfer-git-recovery.test.ts test/portable-snapshot-owner.test.ts test/cli-process.test.ts test/portable-transfer-git-package.test.ts test/git-state-cli.test.ts
npm exec --offline --package=node@22 -- node --import tsx --test --test-concurrency=1 test/portable-transfer-git-recovery.test.ts test/portable-snapshot-owner.test.ts test/cli-process.test.ts test/portable-transfer-git-package.test.ts test/git-state-cli.test.ts
npm run typecheck
npm run build
npm run test:package-bin
```

새 CLI/공통 process adapter·Git helper 변경으로 기존 engineering/native/portable receipt의
code/package pin이 오래될 수 있다. 이 집중 검사 결과를 전체 회귀나 최신 전체 CI로
대체하지 않으며, 다음 통합 단계에서 실제 재실행 후 기존 reader가 쓰는 근거를 갱신한다.

통합 준비에서 engineering 반례 **25 PASS**, portable 계약 **12 PASS**, native **99 PASS**를
다시 실행해 기존 receipt를 갱신했다. native의 pin 수집은 선언된 파일뿐 아니라 상대 import와
호출한 로컬 코드를 기존 source-closure로 포함한다. 저장소 밖 entry/import와 symlink code
dependency도 거부한다. closure/구현 그래프 검사는 합쳐 **6 PASS**다. 실행 ID는
`d6d6cd2cd5f9421dbf27dc981900a84c`, 경계 보완 후 최종 `4dc9f770ea7148209a4c97abdfa7629b`다.
전체 회귀는 이 갱신 뒤 고정 후보에서 별도로 수행한다.

CI의 다른 현재-source gate도 확인해 worktree **51 PASS**, file-profile **83 PASS**와
해당 로컬 복원/측정·RDF 근거를 재생성했다. 이 결과는 여전히 해당 제한 profile의
근거이며 macOS/Windows·전체 Git portability로 승격하지 않는다. 실행 ID는
`676530c0f1b44df08a0521cbef63d3c0`다. 새 공학 기록은 실제 로컬 root 대신 `file://usl-root`
별칭을 사용한다. 다음 작업 조회를 catalog 값으로 연결하는 과정의 TS2322/TS2538은
명시적 실패 반환으로 narrowing을 보완한 뒤 타입 검사를 통과했다.

고정 후보 `62fb18613ef32136117314aabb36604705413859`에서 Linux Node 24.20.0과
22.23.4의 전체 TS 검사는 각각 **701 PASS**, fail/skip/cancel 0이다. 타입·빌드와
locked 산출물 hydration도 통과했다. 실행 `04e010f045ce4058a1e830327540d85c`는
두 전체 검사 뒤 package 단계에서 memory scratch 64 MiB 한도를 초과해 중단됐다.
그 package 결과는 PASS가 아니며 전체 TS 성공 기록과 분리한다. 후속 admission 대기는
`1d7c0d6caee44ff788f86823c9a4db67`에서 실행 없이 종료됐다. 재개 script의 잘못된
artifact 환경변수 이름으로 종료한 `dd6a1bbf7bbe4d0d9d66414cd1fdf27e`도 보존한다.

새 scratch에서 TSX cache를 끈 `7ac4901d4666449288c19f75b71fb880`은 같은 후보의
**Node 22/24 실제 tarball 설치 package gate 모두 PASS**다. 누적 공간 한도는 늘리지 않았다.
이어 `e34a1bb5858f40b39dcb3fba743bfde0`에서 Lean build·Node 24 실제 통합과
초기 CI gate 11개가 통과했지만 `rule-weight-evidence:check`가 실패했다.
변경된 `test/rule-weight-review-cli.test.ts`의 source digest 하나가 오래된 원인이며,
실행 증거의 상태를 바꾸지 않고 graph/JSON-LD를 재생성했다. 수정 결과는
`350386a59b674e24873d33fa77f9acd5`에서 재생성 일치·RDF/SHACL·질의 5개·반례 12개
PASS다. 해당 trace는 여전히 합성 proposal/보관된 offline learner review이며 live W가 아니다.
이 시점의 전체 CI 성공은 아직 주장하지 않으며 나머지 gate는 이어서 확인한다.

후속 고정 후보 `12aa1e102aeb46895924cbd3bd4f189f17c328be`의
`9afbfb930b8c490bbd68c821c8d0fcac`에서는 남은 gate 38개를 모두 실행해 **37 PASS,
1 FAIL**을 보존했다. Node 22 실제 Lean 통합도 4/4 PASS이며, 이전 Node 24 실행 역시
4/4 PASS다. 새 런타임 코드를 바꾸지 않은 문서/trace pin 갱신 이후의 결과다.
이 묶음의 유일한 실패는 `binding-progress:check`: producer가 사용하는 `file://usl-root`
별칭을 consumer의 옛 실제 host 경로 정규식이 거부했다. consumer를 명시적 workspace
별칭 계약에 맞추고, 실제 host 경로를 포함하지 않는지도 RDF validator에 추가했다.
기존 source 정의·PARTIAL/NOT_CLAIMED 상태는 유지한다.

별칭 수정의 재검증 요청 `4d30fa2cfeb74df1b5fbf577a4fdf80d`는 호스트 memory-reserve
한도 때문에 admission 대기 후 **명령을 시작하지 않고 종료**했다. 따라서 이 수정의
실행 PASS나 전체 CI PASS를 아직 기록하지 않는다. 앞서 통과한 gate는 해당 고정 후보의
근거로 보존하며 소스 변경이 없는 전체 701개 TS 검사를 반복하지 않는다.

### CP04 객체 의존성 하위 구현 — 집중 검증 PASS, 후속 빌드·계보 RDF 대기

[객체 의존성 복원](../docs/PORTABLE_TRANSFER_GIT_DEPENDENCIES.md)의
`exportGitObjectClosure`/`importGitObjectClosure`와 반례 포함 검사 13개를 작성했다.
명시한 store의 불활성 object/pack/index만 사유 reader에 복사하고, shallow/partial
원본에서 빠진 부모·blob은 별도로 명시한 store에 있어야 한다. source의 alternates URL,
config/filter/credential helper는 추종하지 않는다. 빈 저장소로 독립 unbundle·Git fsck·
원시 object digest와 전체 inventory를 대조하며, 선택하지 않은 pack 객체를 거부한다.
submodule gitlink/LFS pointer는 실제 외부 payload와 구별해 `NOT_CAPTURED`로 기록한다.
이것은 CP04 전체·recursive submodule·LFS payload·dirty/sparse workspace 지원 완료가 아니다.

집중 실행 요청 `fce90ef08e484c4e9fa995455432dfe8`도 동일 호스트 예비 메모리 조건으로
admission 180초 대기 후 명령 없이 종료했다. 당시 `MemAvailable`은 약 12.6 GB로
요구값 12,884,901,888 bytes보다 작았다. 실행 슬롯이 남아도 이 조건은 유지하며,
직접 실행·다른 wrapper로 우회하거나 메모리 예비 한도를 바꾸지 않았다.
뒤이은 정적 검토에서 게시 목적지 예약, locale 독립 의존성 정렬, 추가 pack 객체와
legacy/확장 LFS pointer 반례까지 보완했다. 이 대기 시점의 신규 코드 타입·런타임 검증은
NOT_RUN으로 보존했으며, 다음 실제 headroom 근거가 생겼을 때 아래 집중 검사를 실행했다.
이전 701 PASS를 이 새 코드의 PASS로 재사용하지 않는다. 미완료 0개는 아직 아니며,
macOS/Windows runner·별도 실기기·live owner
운영/적용 조건도 계속 별도로 남는다.

2026-11-09 12:45 UTC에 headroom 회복을 확인한 뒤 고정 후보
`07bd15faade842f1c5042b91f574f3bdf510abcd`를 실행했다.
`b226c014edb34931a17ca42f9f3092cb`에서 **타입 검사 PASS, binding 생성 일치·RDF PASS,
Node 24.20.0/22.23.4 각각 CP04 13 PASS**, fail/skip/cancel 0이다. 문서 검사와
lineage `--check-current`도 PASS다. 실제 shared clone·depth-1 clone·blob:none filtered
clone을 사용했으며, 명시한 원본 store를 모두 삭제한 뒤 고정 부모 이력/bytes를 조회했다.
원격 접근은 수행하지 않았고 Git 전송 금지 설정을 유지했다. source config의 filter·
credential helper marker도 실행되지 않았다. 이 근거는 객체 이력 하위 계약에만 해당한다.

후속 빌드·변경된 계보 USL/RDF validator 요청 `a2cc69b2630444f3bb8f9aaf296fd10c`는
다시 memory-reserve 조건에 걸려 120초 admission 대기 후 명령 없이 종료했다.
따라서 새 모듈의 declaration build나 갱신된 계보 RDF까지 PASS라고 합치지 않는다.
직전 후보의 37개 gate 성공과 수정한 binding gate 성공은 모두 개별 판본/실행 ID로
보존한다. 이 CI 확인은 로컬 Linux replay이며 새 GitHub Actions run 완료가 아니다.

### CP04 재귀 저장소·LFS 패키지 — 구현 작성, 실행 NOT_RUN

`src/addons/portable-transfer-git-dependency-package.ts`에 export/verify/import를 추가했다.
root의 전체 선택 이력에 있는 각 gitlink를 부모 repository ID·tree OID·entry name·commit과
owner가 지정한 자식 repository ID로 연결한다. 대상 commit은 자식의 선택 이력 안에 있어야
하며, root 밖의 추가 저장소·남는/빠진 binding·repository ID 기준 순환·깊이/총량 초과를
거부하도록 구현했다. URL이나 같은 commit 값으로 별도 저장소의 권한을 추정하지 않는다.

기본 LFS pointer가 요구하는 실제 SHA-256·size를 호출자가 명시한 로컬 파일에서 검사하고,
각 복원 bare 저장소의 `lfs/objects`에 실제 payload를 둔다. 공유 파일도 저장소별 복원 비용을
합산한다. 빠진 Git link binding/LFS source는 `EXTERNAL_REQUIRED`이며 자동 원격 보충은 없다.
export는 사유 공간의 독립 import를 거쳐 게시하고, import는 Git fsck·객체 digest·고정 자식
commit과 LFS payload를 대조한다. `verify`의 bytes/선언 검사와 Git import 검증은 구별한다.
이 구현은 아직 실행으로 입증되지 않았으며 전체 workspace 상태를 `NOT_CAPTURED`로 유지한다.

새 검사 정의 13개는 SHA-1/SHA-256의 root→child→grand 이력, 모든 원본 삭제, 실제 LFS
bytes·공유 copy 예산, 누락 commit·binding·payload, 순환·깊이·총량, repin한 손상 bundle,
기존 목적지·symlink 반례를 다룬다. 객체 하위 검사와 합쳐 26개를 실행할 예정이었지만,
`7bbe3a72d0744be0a16f64e88c7ae826`는 admission 180초 후 **아무 명령도 시작하지 않고
종료**했다. 당시 가용 메모리는 약 12.4 GB로 12,884,901,888 bytes 예비 한도보다 작았다.
같은 차단 조건에서 새 근거 없는 재실행을 반복하지 않았다. 무거운 검증과 별개인 가벼운
문서 경로 검사는 통과했다. 새 코드의 타입·declaration build·실제 26개 검사는 NOT_RUN이다.

```sh
npm run typecheck
npm run build
node --import tsx --test --test-concurrency=1 test/portable-transfer-git-dependencies.test.ts test/portable-transfer-git-dependency-package.test.ts
npm exec --offline --package=node@22 -- node --import tsx --test --test-concurrency=1 test/portable-transfer-git-dependencies.test.ts test/portable-transfer-git-dependency-package.test.ts
```

위 명령은 관리형 admission이 허용될 때 재개한다. CP04 전체의 dirty/index/sparse 상태
연결과 실제 OS/장치 인수, 나머지 native/운영 항목은 계속 미완료로 유지한다.

### P07 GitHub 서비스 관측 — 구현 작성, 실행 NOT_RUN

메모리 차단 중 P06에만 의존하는 독립 P07을 진행했다.
[Native GitHub 계약](../docs/NATIVE_GITHUB.md)과 `src/addons/native-github.ts`는 신뢰한
owner host의 API base/version·scope/policy digest·repository ID/node ID·native Git ID·
고정 commit/PR pin만 사용한다. 요청 JSON은 URL·header·credential·다른 native identity를
지정할 수 없다. 같은 URL/OID로 다른 repository 권한을 얻지 못하도록 ID/node/native
대응을 별도로 대조한다. PR head fork의 관측이 fork API 호출 권한을 추가하지 않는다.

commit/PR 관측은 repository metadata를 앞뒤로 읽는 최대 세 GET이며, HTTP redirect·
304·실패·bytes/시간 한도를 HOLD로 처리한다. 토큰 callback은 host 전용이고 목적지·
scope·policy 문맥을 받는다. PUBLIC 모드에서는 callback을 호출하지 않는다. 결과는
선택한 사실만 포함하며 임시 clone token·본문·credential을 보관하지 않는다. `prepare`
handle은 adapter 내부에서만 유효하고, `revoke`는 진행 중/후속 요청과 늦은 credential의
추가 호출을 차단하도록 구현했다. 로컬 Git 객체 검증이나 repository 소유권 증명은 아니다.

`test/native-github.test.ts`에 mock transport 기반 경계 18개, 별도의
`test/native-github.integration.ts`에 공개 GitHub GET 검사 2개를 작성했다.
공개 `octocat/Hello-World`의 repository/commit/PR pin은 GitHub connector의 **별도 GET**으로
확보해 `test/fixtures/native-github-public.json`에 선택 필드와 원문 URL만 기록했다.
초기에 추정한 SHA `7fd1a60b01f91b314f5999e9cfbaaaafc1c5bb23`은 422였으며,
실제 branch와 Git commit API를 조회해 `7fd1a60b01f91b314f59955a4e4d4e80d8edf11d`로
고정했다. 이 source 조회는 adapter가 통과했다는 근거가 아니다. private credential이나
private repository를 사용하지 않았고 GitHub의 메시지/변경 API도 호출하지 않았다.

문서 검사 결과는 active 85개·archive hash 23개 확인·깨진 링크 0개다. 새 코드의 타입,
Node 22/24 mock 실행, 실제 API 2개 검사는 아직 **NOT_RUN**이다. 13:54 UTC preflight에서
사용 가능 메모리는 11,902,867,456 bytes로 예비 한도 12,884,901,888 bytes에 미달했다.
실행 슬롯이 4개여도 admission 조건을 우회하지 않았고, 같은 조건에서 새 job을 반복해
제출하지 않았다. 원래 native 구현 projection의 P07 PLANNED를 PASS로 바꾸지 않았다.

```sh
npm run typecheck
npm run build
node --import tsx --test test/native-github.test.ts
npm exec --offline --package=node@22 -- node --import tsx --test test/native-github.test.ts
node --import tsx --test test/native-github.integration.ts
```

메모리 예비 한도는 `proxmox-runtime-guardrails`의 `SKILL.md`에 있는
"use the shared runner's admission, storage and resource checks" 원칙에 따라 유지한다.
이 규칙은 외부 owner 작업을 중단하거나 host 한도를 임의 변경할 권한을 주지 않는다.
이 skill을 저장소 밖 상대 링크로 추가한 첫 문서 검사는 broken link 1개로 실패했다.
이동 가능한 문서에는 skill 이름과 적용한 문장을 남기는 방식으로 수정한 뒤 재검사했다.

### CP09 registry와 소규모 검사 완료 — 복합 job의 차단과 구분

CP09의 [registry](../research/standard-profiles/registry.json),
[source lock](../research/standard-profiles/source-lock.json),
[계약 코드](../src/addons/standard-profiles.ts), [사용 문서](../docs/STANDARD_PROFILES.md)를
추가했다. 기존 22 assessments·40 technologies·12 controls의 정확한 ID와 원문 record/digest를
유지한다. 각 profile은 term·입출력 syntax/operation 방향·entailment·context·loss report·
자원 allowance·engine/source/suite pin·명시적 version migration·후속 책임을 갖는다.
source lock과 초기 74 profile을 보존하는 Python 검사는 통과했다. 이 생성/보존 작업은
runtime나 공식 standards suite 실행이 아니며, `NOT_A_STANDARDS_SUPERSET` 판정을 유지한다.

전역 job의 메모리 차단을 모든 검사에 넓게 적용했던 실행 계획을 수정했다. **임시 Git
저장소/설치 작업을 만들지 않는 작은 순수 계약 검사, 읽기 전용 타입 검사와 제한된 공개
API GET**을 각각 짧은 실행으로 분리했다. Node heap 96 MiB(타입/declaration은 256 MiB),
명령별 30–70초 종료 한도, log/file 1 MiB 한도와 core dump 금지를 적용했다. heap 한도는
전체 RSS/cgroup 한도를 뜻하지 않는다. declaration 출력은 8개 파일·33,117 bytes였다.
관리형 복원/패키지/대량 회귀 job의 admission이나 host 메모리 예비 한도를 변경하지 않았다.

| 새 검사의 실제 결과 | 범위 |
|---|---|
| CP09 Node 24.20.0 **12 PASS**, Node 22.23.4 **12 PASS** | 74 ID·원문 보존, 제한된 선언 선택, 손실·방향·normative 접근·예산, source/role/version 변조와 migration 반례 |
| P07 각 Node 버전 **18 PASS** | mock transport의 정체성·scope·credential·timeout·철회 경계 |
| P07 각 Node 버전 **2 PASS** | 고정한 공개 GitHub repository/commit/PR에 실제 HTTPS GET; private credential/Enterprise 검증이 아님 |
| 새 모듈/테스트 9개 엄격한 타입 검사 PASS | CP04 객체/재귀 package, P07, CP09와 해당 테스트; 전체 프로젝트 CI 대체가 아님 |
| 새 모듈 4개 declaration 생성 PASS | 배포 타입 출력 가능성을 확인; 실제 package 설치 gate 대체가 아님 |

모두 fail/skip/cancel 0이다. Node 22의 한 command는 P07 18개와 CP09 12개를 합친
30 PASS이며, 위 항목과 다시 합산하지 않는다. CP09 첫 terminal 12 PASS 뒤 raw log 보존을
위해 동일 후보를 한 차례 더 실행해 최종 12 PASS를 기록했다. 오래된 701 PASS를 새 전체
suite의 실행 결과로 승격하지 않는다.

실제 명령·source bytes pin·exit code·log SHA-256은 아래 로컬 evidence 경로의
`summary.json`에 보존했다. 실제 private registration이나 credential은 포함하지 않는다.

- `.usl/local/checks/pure-3ba68a48819c44aea8ba5199092446e7`: P07 Node 24 18개, Node 22 P07/CP09 30개.
- `.usl/local/checks/readonly-ffe91ef42e294d03bb1526ef85c01434`: 엄격한 타입 검사와 공개 API 2개씩.
- `.usl/local/checks/declarations-12a7ef681b534cac9380e4e9e946389e`: declaration 8개 출력.
- `.usl/local/checks/registry-ee81f9d515844044a17353f994bc8a32`: 최종 Node 24 CP09 12개.

Developer connector도 재확인했다. capability 응답의 worker는 같은 dev-01이며 현재 노출된
도구에는 `exec_start`가 없다. 따라서 별도 장치나 실행 가능한 대체 runner가 확인됐다고
기록하지 않는다. 앞선 소유 관리형 run 9개의 systemd scope는 모두 inactive/빈 cgroup으로
확인했다. 이 시점에는 새 CP04 재귀 Git fixture와 새 SDK package 설치·전체 CI·갱신 계보
RDF가 미완료였다. 문서 검사는 active 86개, archive hash 23개, 깨진 링크/절대 파일 링크
0개로 통과했다. 이후 계보 RDF의 결과는 다음 기록과 같다.

읽기 전용 Python 계보 검사는 Node workspace-copy 검사와 별도로 실행했다. 고정 후보
`fac906f`에서 `--check-current`와 RDF/SHACL·변조 반례 **29개가 PASS**다.
대상은 167 commits·768 artifacts·1,531 resources·2,854 links·37,805 triples다.
원시 기록은 `.usl/local/checks/lineage-readonly-45eefdcdc03948dc9c3ed1da7358d2ee`에 있고,
현재 내용 검사는 4.475초, RDF 검사는 32.121초였다. 시스템 Python에는 RDFLib가 없어
기존 offline uv 환경의 Python 3.12.13·RDFLib 7.6.0·pySHACL 0.40.1을 사용했다.
주소 공간 768 MiB·명령 90초·log/file 1 MiB 한도와 bytecode/core dump 금지를 적용했다.
실제 workspace copy를 만드는 TypeScript relocation 검사와 CP04/설치/전체 회귀는
이 읽기 전용 결과에 합치지 않는다.

### CP12 revision DAG·충돌 보존 인수

[revision consumer](../src/addons/revision-merge.ts)와 [계약](../docs/REVISION_MERGE.md)을
구현했다. resource identity, immutable revision, representation, raw-byte payload를 분리하고
parent DAG로 후속/동시 변경을 구별한다. clock/mtime/LWW를 winner로 쓰지 않는다.
동일 operation의 재수입은 멱등이며, 같은 ID/actor counter의 다른 유효한 기록은 양쪽
bytes·provenance를 유지한 HOLD다. missing parent·cycle·cross-resource parent·actor counter
역행/재사용·incarnation 재할당도 구별한다.

writer는 host가 발급한 process-local handle이다. 같은 actor/device 이름으로 복원한
consumer도 새 incarnation을 발급하며, JSON handle이나 다른 consumer의 handle은 거부한다.
scope·정확한 history/frontier·등록 policy/version/digest를 확인하고, 외부에서 현재 writer의
incarnation으로 새로운 기록이 오면 그 writer를 철회한다. actor/peer의 실제 신원을 인증했다는
주장은 하지 않는다. 저장은 in-memory이며 실제 owner CAS/활성화를 수행하지 않는다.

기본 import와 preserve 정책은 충돌을 그대로 남긴다. 명시적 선택 또는 owner가 등록한
`GROW_ONLY_STRING_SET`만 새 merge revision을 만든다. policy·selector·모든 입력 parent pin·
선택 방식·plan digest를 기록하고, 수입한 merge도 실제 parent bytes로 재계산한다.
집합 원소 제거·중복/list 오용·잘못된 UTF-8/JSON/Unicode·위조된 merge 결과를 거부한다.
동일한 결과 bytes도 다른 결정/provenance의 revision이면 자동 소거하지 않는다.

처음 관련 **17 PASS**와 타입 검사를 `.usl/local/checks/revision-5ce784063724411dabfb871e2154d4aa`
에 보존했다. 이후 incarnation/counter·binary 표현·동일 값의 동시 변경·900,002-byte 공유
입력·initial pin 짝 검사를 보강하고, graph/merge의 work budget 및 typed-set decode cache를
한 작업 안에서 공유하도록 했다. 최종 **Node 24.20.0/22.23.4 각각 21 PASS**, fail/skip/cancel 0,
엄격한 타입 검사·declaration 생성 PASS다. 앞선 17개와 최종 21개는 겹치므로 합산하지 않는다.

최종 원시 로그·명령·source SHA-256·exit code는
`.usl/local/checks/revision-final-c5e445cfe30d4edaa113373ccd3706d3/summary.json`과 같은 폴더에
있다. 명령은 새 모듈 범위로 한정했으며 Node heap 96/256 MiB, 명령 45초, log/file 1 MiB,
core dump 금지를 유지했다. 외부 I/O와 임시 Git 작업환경을 만들지 않는 검사다.

tombstone의 기초 경계도 확인했다. 삭제 전 backup, delete-vs-update와 tombstone 뒤의
CONTENT를 자동 활성화하지 않는다. 하지만 peer acknowledgement, retention/GC,
epoch 재가입 및 restore-as-new는 **CP13 미완료**다. 실제 다기기 왕복/owner 운영 또는
전체 CI 완료로 이 21개 결과를 확대하지 않는다. 17:00 UTC 관리형 runner는 사용 가능
메모리 11,894,300,672 bytes로 기존 12,884,901,888 bytes 예비 한도에 계속 미달했다.

### CP13 peer ack·retention·archive compaction

[retention consumer](../src/addons/revision-retention.ts)와 [사용 계약](../docs/REVISION_RETENTION.md)을
추가했다. closed membership의 owner/peer Ed25519 key를 구별하고, 현재 policy·epoch·anchor·
history·private channel 문맥에 묶인 challenge/ack를 검증한다. 같은 ack replay는 만료 시간을
갱신하지 않는다. 인증 전 replacement는 기존 live peer를 퇴출시키지 않으며, 과거 handle의
revoke가 새 peer의 ack를 없애지 않는다.

retention은 owner monotonic 관측으로 계산하며 source mtime/declaredAt/wall clock을
사용하지 않는다. 누락/만료 peer·open membership·경쟁 update·잘못된 archive/signature는
원본을 유지한다. 실제 archive bytes의 read-back과 owner signature 후 active payload를
checkpoint/별도 archive로 분리한다. 모든 header·tombstone·operation identity를 보존하고,
hydrate에서 원래 history digest와 다음 epoch digest를 각각 확인한다. 실제 파일 삭제와
durable owner current-pointer CAS는 수행하지 않는다.

새 epoch는 새 peer 문맥/서명을 요구한다. old backup과 old-epoch update를 새 envelope로
감싼 경우도 자동 활성화하지 않는다. `restoreAsNew`는 사용하지 않은 새 native ID·새
revision·정확한 source pin/selector·`derivedFrom` lineage를 요구하고 source archive를
반환한다. 원래 withdrawn ID는 그대로 남는다. 이력의 actor incarnation을 다른 epoch에
재사용하거나 미래 epoch를 parent로 삼는 입력도 거부/HOLD한다.

초기 타입 검사에서 restore-as-new의 공통 검사 인자 누락으로 TS2554가 발생해 수정했다.
첫 보존 로그 `.usl/local/checks/retention-86d113113f44453ebd3776febafe8695`에는 반례 코드의
array index 두 곳에 대한 TS2532가 남아 있다. byte 존재가 확실한 테스트 입력에 명시적
non-null 확인을 넣은 뒤 `.usl/local/checks/retention-b8e39b89cf264661a0732d72bc2e9c20`에서
양쪽 Node의 41개 검사가 통과했다. 이어 정적 검토에서 인증 전 peer replacement가 기존
문맥을 철회할 수 있던 경계를 고치고, 다중 GC·재시작·늦은 signer·전체 read budget·archive
손실 반례를 보강했다. 첫 41개와 최종 결과는 겹치므로 합산하지 않는다.

최종 `.usl/local/checks/retention-final-e1a6411dc0494dd3b8d5825e58a940f9`에서
**Node 24.20.0/22.23.4 각각 47 PASS**, fail/skip/cancel 0이며, 엄격한 타입 검사와 declaration
생성도 PASS다. 47개는 CP12 기존 21개와 CP13 26개다. 실제 Ed25519 sign/verify와 가짜 owner
archive를 사용했고, private key를 JSON이나 로그에 기록하지 않았다. Node heap 96/256 MiB,
명령 45초·log/file 1 MiB·core dump 금지를 유지한 작은 메모리 내 검사다.

이 결과는 scoped protocol/데이터 변환의 근거다. 실제 peer 장치의 durable 수신, production
archive의 영속성, owner 권한의 현재 유효성 또는 전체 CI 성공으로 승격하지 않는다.
18:12 UTC 관리형 runner의 사용 가능 메모리는 11,738,691,584 bytes로 예비 한도
12,884,901,888 bytes보다 작았으며, 임시 Git/설치 작업의 admission 차단은 그대로다.

### CP14 owner 대조와 대기 중 CP04 Git fixture 인수

[owner reconciliation](../docs/OWNER_RECONCILIATION.md)은 historical intent/receipt를 그대로
보관하고 exact operation namespace/key/semantic digest, owner/scope/resource/effect domain,
현재 state/token pin을 별도 observation에서 비교한다. 조회 전 예약과 이후 결과를 hash chain에
append하며, request 재사용·history 변조·unknown/nonterminal·만료·철회·timeout·늦은 응답·
예산 초과를 HOLD한다. 재시작에서도 미확인 예약을 자동 재조회하지 않고 누적 query 예산을 유지한다.
조건부 변경은 live 관측과 등록된 owner idempotency/CAS 범위에서 state/token을 재확인한
dry plan만 반환한다. 실제 mutation port가 없고 owner mutation 요청 수는 0이다.

초기 편집에서 누락된 닫는 괄호를 수정했다. 첫 보존 타입 검사에서는 테스트 코드의 union
`includes` 인자 TS2345와 readonly digest 대입 TS2540이 실패했다. 이를 수정하기 전의
Node 24 계약 **31 PASS**와 타입 실패는
`.usl/local/checks/owner-reconciliation-66845542ff7f43b792bd030d59078cee`에 보존했다.
최종 `.usl/local/checks/owner-reconciliation-final-de7c1ea92896433f92c89a00ed7a3f67`에서는
**Node 24.20.0/22.23.4 각각 33 PASS**(mock 계약 31 + 실제 owner read 2), 엄격한 타입과
declaration 생성 PASS다. Node heap 96/256 MiB, 명령 45초, log/file 1 MiB, core dump 금지를
유지했다. 같은 계약 검사를 중복 합산하지 않는다.

실제 조회 대상은 이번 작업에서 이미 완료한 명시적 managed run 한 건이다. private 등록
directory/project/run ID에 한정해 canonical owner ledger와 실제 systemd user scope를 조회했다.
ledger에서 operation 의미를 독립 재계산하고 상태 조회 전후의 source digest를 비교했다.
결과는 **MANAGED_RUN_LIFECYCLE_ONLY**다. 원래 제출 intent 대신 DERIVED_OWNER_REFERENCE를
사용하며 해당 job의 업무 효과, HSWM 적용, owner CAS 또는 분산 중복 방지 성공을 뜻하지 않는다.
등록 파일은 ignored local 폴더에만 있고 raw 경로·환경·token을 public 관측에 넣지 않았다.

19:03 UTC 재확인에서 관리형 memory reserve 차단이 해소되어 실제 임시 filesystem 검사도
재개했다. 실행 `9a1f2aafedf34d3ca42e89b2db7cd424`에서 Node 22/24 각각 recovery bridge
**2 PASS**: 기존 `connectCliReconciler`로 실제 receipt를 읽고 별도 reconciliation을 한 번만
append하며, 원래 intent 불변·permanent lock·unsupported owner의 UNKNOWN/조회 0회를 확인했다.
따라서 CP14의 서로 다른 검사는 각 Node에서 총 **35개**다. 실제 business owner나 durable
distributed protocol의 완료로 확대하지 않는다.

그 직전 실행 `9ff6975bb34d4cbfb4030dce77b4ed1f`는 CP04 재귀/LFS fixture **13개**와 기존
CLI recovery **8개**, 합계 **21 PASS**를 Node 22/24 각각 기록했다. 모든 Git 원본 삭제 후
독립 복원, SHA-1/SHA-256 gitlink, 실제 LFS bytes, missing/corrupt payload·edge·cycle·depth·
aggregate 예산·기존 목적지 보존을 확인했다. 과거 admission 실패는 위에 보존하고 이 새 실행으로
Git fixture의 NOT_RUN을 해소한다. dirty/sparse 통합, 최신 전체 suite·설치 package는 별도다.
두 관리형 실행은 RAM 2 GiB, disk 1 GiB, private tmpfs 64 MiB, 각 180/300초로 제한했다.
원시 node22/node24 로그와 source hash는 해당 run의 artifact store에 남아 있다.

### CP14 포함 최신 후보 — 전체 837개와 설치 패키지 검사

고정 후보는 `65e348a538f33e5cd399c0b75d5406e8e4121065`다. 최초 관리형 실행
`3999e1963e68499dbb62cf6d6f22ec18`에서 전체 타입 검사와 build는 각각 7.76/6.22초에 PASS했다.
test file 동시 수 1개인 Node 24 전체 검사는 **300초 timeout(exit 124)**이었다. 종료 전
410개 PASS line을 확인했지만 전체 PASS로 집계하지 않았다. 보고된 개별 검사 시간 합계는
241.61초이고 가장 긴 CLI 계약 검사는 11.68초였다. 같은 직렬 실행을 시작한 Node 22는
이 결과에 따라 해당 소유 job scope를 중단했고, 그 시도의 package 검사는 NOT_RUN이다.
원시 로그·부분 summary·별도 cancellation 기록과 관리형 종료 `-15`를 그대로 보존한다.

test file 동시 수를 **2개**로 바꾼 실행 `e6bb5046cbc24776b8c1558b3184009b`에서는 아래 결과를
얻었다. RAM 4 GiB·disk 1 GiB·private tmpfs 64 MiB를 유지했고, 재시도의 supervisor 한도는
780초로 줄였다. 앞 실행의 약 408.5초를 누계에 포함했으며 두 실행의 실제 wall 합계는 약
887초로 1,200초 예산 이내다. 실패 후 새 시도로 이전 비용을 지우지 않았다.

| 검사 | 결과 |
|---|---|
| Node 24.20.0 전체 `test/*.test.ts` | **837 PASS**, fail/skip/cancel/todo 0; 221.03초 |
| Node 22.23.4 전체 `test/*.test.ts` | **837 PASS**, fail/skip/cancel/todo 0; 233.46초 |
| Node 24 실제 tarball 설치·CLI bin·현재 등록된 모든 SDK export·MCP | **PASS**, 10.86초 |
| Node 22 같은 설치 package gate | **PASS**, 10.95초 |
| 실행 전후 HEAD/tracked bytes | **동일 후보 유지** |

837개에는 CP04 재귀/LFS, CP12/13과 CP14 계약·filesystem recovery bridge가 포함된다.
실제 managed-run owner 조회 2개와 공개 GitHub 조회, Lean integration은 별도 범위다.
이번 package gate는 현재 manifest에 등록된 export를 검사했다. 새 CP04 dependency/P07/
CP09/CP12/CP13/CP14 addon의 source 모듈을 public subpath에 등록했다는 뜻은 아니다.
전체 CI의 모든 generator/외부 서비스/다른 OS 완료로 확대하지 않는다.

```sh
node --import tsx --test --test-concurrency=2 test/*.test.ts
npm exec --offline --package=node@22 -- node --import tsx --test --test-concurrency=2 test/*.test.ts
node --import tsx --test test/cli-package-bin.integration.ts
npm exec --offline --package=node@22 -- node --import tsx --test test/cli-package-bin.integration.ts
```

같은 후보의 development-lineage `--check-current`와 독립 RDFLib/pySHACL도 PASS했다.
175 commits·780 artifacts·1,551 resources·2,886 links·38,265 triples 및 부정 변조 29개다.
근거는 `.usl/local/checks/owner-reconciliation-lineage-f277c30a8b0048ff966ff45aa3ebccc2`에
보존했다. 문서 link 검사 역시 89 active documents·23 archive hashes, broken/absolute links 0이다.
후속 검증 기록·lineage commit은 이 실행 후보와 구별한다.

### SDK 9개 subpath와 P07 profile·dispatcher·agent 연결

새 addon을 package manifest에 등록하고 실제 설치 gate가 각 public subpath와 예상 API
symbol을 검사하도록 했다. 등록 경로는 `usl/git-dependencies`, `usl/git-dependency-package`,
`usl/native-github`, `usl/native-github-profile`, `usl/standard-profiles`, `usl/revision-merge`,
`usl/revision-retention`, `usl/owner-reconciliation`, `usl/storage-guard-reconciliation`이다.
모듈 import로 실제 owner를 등록·조회하거나 credential을 읽지 않는다.

P07의 opaque host registry를 기존 native profile runtime, dispatcher, agent session에 연결했다.
owner/scope/policy/resource/representation/locator를 대조한 뒤 등록된 API reader만 호출한다.
GitHub facts digest는 raw content digest·필수 원문 bytes와 구분한다. PR drift·철회·복사한
host·누락 registration은 실제 fixture CLI 효과 전에 HOLD하고 기존 operation dedup/CAS를
유지한다. GitHub가 없는 기존 environment의 digest vector도 유지했다.

첫 타입 검사에서 Zod optional 필드의 `undefined`와 exactOptionalPropertyTypes 간 TS2375가
발생해, 없는 필드를 반환값에서 생략하도록 수정했다. 첫 관리형 집중 실행
`6f0b124ddbfd4b6885ea91e0d29fc383`은 타입 PASS, **19 PASS/1 FAIL**이었다. 실패는 새 동시
CAS 테스트가 기존 store의 필수 initial snapshot을 빠뜨린 fixture 오류였고, 이를 넣어 수정했다.
실패 로그는 보존했다.

후속 `0d2a519e885f42c9b85edc7c108c7695`에서는 전체 타입·build, Node 24.20.0/22.23.4 각각
native 묶음 **131 PASS**, native projection 반례 **3 PASS**, 두 버전 실제 설치 package
gate가 통과했다. 131은 기존 99 + P07 adapter 18 + profile/store 10 + dispatcher/agent 4다.
실제 공개 GitHub 검사는 각 Node에서 **3 PASS**(기존 repository/commit·PR 2 + profile
prepare/recheck 1)로 별도 기록했다. private credential이나 운영 agent/model을 호출하지 않았다.
profile/dispatch/agent 테스트의 GitHub와 model은 mock이고 marker를 쓰는 로컬 fixture CLI는
실제 실행이다. 공개 API 검사에서는 읽기 전용 GET만 사용한다.

현재 native progress는 P01–P10의 `IMPLEMENTED_BOUNDED`와 P11/P12의 `PLANNED`를 구분한다.
역사적 계획과 미실행 수용 명세의 원문은 유지한다. source closure·131개 원시 TAP·출력 hash를
기존 checks/graph/trace에 연결했으며, 영수증을 서명된 외부 증명으로 승격하지 않았다.
package pin 변경에 따라 engineering 반례 25개와 portable 계약 12개도 실제 재실행해 해당
기존 receipt를 갱신했다. worktree/development progress 및 최신 전체 회귀는 이어서 수행한다.
위 관리형 실행은 RAM 4 GiB·disk 1 GiB·private tmpfs 64 MiB, 최초 400초/후속 600초 한도다.

source commit `ec34b18d96a1b0e8c57818606008c89a975e20b9` 뒤 실행
`ca012873995241dbb865aad91b5dcf7c`에서 package pin을 소비하는 worktree **51개**, development
progress **83개**를 재실행해 기존 reader의 receipt/graph를 갱신했다. native RDF/SHACL은
12개 work 중 10개 bounded 구현, 100개 관계·509 triples·부정 변조 10개를 통과했다.
engineering RDF/SHACL(부정 3개), portable RDF/SHACL(질문 8개·부정 11개), binding-progress
현재 pin 검사가 통과했다. 원래 partial-worktree·비원자·cross-device 미실행 범위는 유지한다.

고정 후보 `a1a76d927ed4345aafc41b7d7c9f582956bc0368`의 전체 회귀는 관리형 실행
`6d85a282c4dc4fb6ac74d3e343e6ed01`에서 **Node 24.20.0/22.23.4 각각 851 PASS**,
fail/skip/cancel/todo 0이다. 각각 227.53/240.85초, test file 동시 수 2개였다. 시작·종료 시
HEAD와 tracked bytes가 같았다. `ec34b18` 이후 코드·package·타입 설정·설치 gate 소스에
차이가 없음을 Git diff로 별도 확인했다. 따라서 앞의 두 버전 설치 결과는 같은 구현 bytes를
검사한 근거이며 이번 전체 테스트와 중복 합산하지 않는다.

같은 실행에서 development-lineage current pin과 RDF/SHACL(180 commits·785 artifacts·
1,561 resources·2,901 links·38,485 triples·부정 29개), worktree/development/engineering/
portable의 현재 pin 검사, 문서 link 검사까지 PASS했다. supervisor 한도 750초,
RAM 4 GiB·disk 1 GiB·private tmpfs 64 MiB였으며 약 517초에 종료했다. native 131개와
관련 source pin 재실행 이후 남은 전체 회귀를 완료한 결과이며, 모든 CI job·OS·owner 운영
수용 조건을 완료했다는 뜻은 아니다.

### CP04 선택 recursive workspace — dirty/sparse와 실제 payload 연결

[workspace profile](../docs/PORTABLE_TRANSFER_GIT_WORKSPACE.md)은 source object store와
configuration을 실행 경계에서 분리하고, HEAD/선택 refs·index·working·sparse patterns를
독립 capture한다. 고정 history와 index/resolve-undo blob, 실제 LFS bytes를 함께 보관하며
빈 경로에 self-import한 뒤 원본을 재관측해야 package를 게시한다. 실제 복원은 source
gitfile/common-directory 경로를 복사하지 않고 새 topology를 구성한다. 기존 raw-state의
HOLD를 완화하거나 전체 실행 환경/원자 snapshot으로 승격하지 않았다.

초기 실험 `fb14000b010c4177856448297b9dc89e`에서 **Git 2.47.3**의 sparse index를 private
bare reader에서 확장하고 split index를 source 밖에서 병합할 수 있음을 확인했다.
`674d57039b5945c3bfa474f54d0daacc`의 codec 검사 11개는 통과했지만 Buffer generic의 TS2345가
발생했다. 배열을 `Buffer[]`로 명시한 뒤 타입 오류를 수정했다.

첫 통합 `67e58e4728f641018d0bd80aeacfdada`는 index 11 + workspace 9, **20 PASS**였다.
이어 verifier 자체를 공격한 `6ee7eacfab754828841a2f879f53c8ea`에서 **1 FAIL**을 재현했다.
다시 hash한 parent state가 child-owned 파일을 ABSENT라고 선언해도 child 복원으로 그 파일을
생성한 뒤 성공을 반환했다. parent/child·symlink 경계의 중복 소유를 거부하고, 모든 nested
worktree 생성 후 각 working entry를 실제 파일과 대조하도록 수정했다. 성공한 자체 생성
패키지의 hash만으로 그 선언을 참으로 취급하지 않는다.

후속 `9d92ba7a7cd942a590feee10aff92fd1`은 **28 PASS/1 FAIL**이었다. 남은 실패는
`--no-checkout`으로 만든 fixture에 index/파일이 없는 상태에서 파일 복원을 기대한 문제였다.
fixture에서 실제 index와 파일을 구성하고 원본 bytes를 먼저 확인하도록 수정했다. 원본
index가 없을 때 HEAD로 데이터를 발명하는 fallback은 추가하지 않았다. 세 실패 로그를
보존했다.

최종 집중 실행 `65ccc5902c5c4ea4931e740b1e07f4b6`에서 Node 24.20.0/22.23.4 각각
**64 PASS**, fail/skip/cancel 0, 전체 타입·build PASS였다. 64개는 신규 codec 11 + workspace
20과 기존 객체 13 + 재귀/LFS 13 + raw-state 6 + CLI 1이다. 실제 tarball 설치 후 모든
public SDK export와 bin/MCP를 검사했고, 새 `usl-git-workspace-{export,verify,import}/v1`
schema로 export→원본 삭제→verify→import, 기존 목적지 거부를 두 Node 버전에서 통과했다.

검사는 SHA-1/SHA-256, staged A/working B, cone/non-cone sparse, split/expanded index,
skip-worktree/assume-valid/intent-to-add, conflict/resolve-undo, linked worktree별 패턴,
parent gitlink보다 앞선 child HEAD, gitlink를 일반 파일로 바꾸는 상태를 포함한다. 모든
source와 cache 삭제 뒤 actual LFS bytes와 Git objects를 읽었다. source cache에만 있는
미선택 child commit, source drift, unsafe/긴 symlink chain, 변조 payload, owner/path 불일치,
기존/동시 목적지, config include·진행 중 operation은 거부했다. recheck는 Git 명령 없이
복원 config/index/전체 bytes를 먼저 검사해 변경된 callback을 실행하지 않는다.

이번 실행은 Linux/선택 profile의 근거다. permission은 executable bit만, ignored data는
명시 선택만 다룬다. stash/reflog/진행 중 operation 재개·실제 owner snapshot·고급 profile의
native owner 활성화·교차 OS/실기기는 별도다. shared runner 한도는 RAM 2/4 GiB·disk 1 GiB·
private tmpfs 64 MiB, 실행별 90–500초로 유지했고 실패·재실행 비용을 함께 남겼다.
현재 source/package pin을 소비하는 native/engineering/worktree/development 기록과 전체
회귀는 다음 통합 검사에서 실제 재실행한다.

구현 commit `7ea2a2d702a9e3dd4e0dd6ea4ce7abd2abe16600` 뒤 실행
`8eb80ab89a604405b43e4f1b32199ef1`에서 Node 24 native 묶음 **162 PASS**, projection 반례
3 PASS, native RDF/SHACL(545 triples·106 관계·부정 10개)이 통과했다. P04의 raw owner CAS와
선택 workspace 복원을 서로 다른 범위로 명시했고 advanced owner 활성화로 승격하지 않았다.
engineering 반례 25개, portable 계약 12개, worktree 51개, development progress 83개를 실제
재실행해 기존 receipt를 갱신했다. engineering/portable RDF와 binding-progress pin 검사도
PASS다. 이들 묶음은 기존 전체/집중 검사와 겹치므로 합산하지 않는다.

고정 후보 `f816db88519d9372a3bda44223446547011d05cc`에서 관리형 실행
`be6b2d0e0b694f3ba3ec2e9f76593d48`의 전체 회귀가 Node 24.20.0/22.23.4 각각
**882 PASS**, fail/skip/cancel/todo 0이었다. test file 동시 수 2개, 각각 234.99/242.94초다.
시작·종료의 HEAD/tracked bytes가 같았고 `7ea2a2d` 이후 코드·package·타입 설정·설치 gate
소스 차이도 없었다. 집중/설치 실행 `65ccc590...`이 기록한 14개 source hash 역시 모두
현재와 일치했다. 마지막 전체 타입 검사는
`.usl/local/checks/workspace-types-02ff1971cbc841e3ba5f19cf8dbc092a`에 PASS로 보존했다.

같은 전체 실행에서 lineage current pin과 RDF/SHACL(185 commits·792 artifacts·1,573
resources·2,920 links·38,759 triples·부정 29개), worktree/development/engineering/portable
현재 pin 검사, 문서 link 검사까지 PASS했다. 90 active documents·23 archive hashes,
broken/absolute filesystem links 0이다. supervisor 한도 750초, RAM 4 GiB·disk 1 GiB·
private tmpfs 64 MiB로 약 524초에 종료했다.

CP04의 위 8회 관리형 실험/검증 wall time 합계는 **899.465초**다. 실패·반례 실행을 빼거나
새 검증으로 누계를 초기화하지 않았다. 초기 실패는 첫 구현 commit 전 working-tree 실행
로그이며, 뒤의 `7ea2a2d`가 실패한 판본이라고 주장하지 않는다. 모든 후속 검증/문서 commit은
해당 실행 후보와 구별한다. 전체 CI·모든 OS·실기기·owner 운영 수용 완료를 뜻하지 않는다.

### CP08 pinned source-text fragment와 owner 범위 검색

[fragment 계약](../docs/FRAGMENT_BINDINGS.md)은 원래 source/revision/representation/byte pin과
selector/provenance를 보존하고, owner 등록 source에서 exact/prefix/suffix 전체를 검색한다.
원문 selector를 실제 bytes에서 먼저 검증한다. 모르는 revision, 없는 원문·후보, scope/pin
불일치, expiry/revocation/cancellation/budget은 HOLD이고 전체 범위를 검증한 0개/1개/여러
match만 MISSING/MATCHED/AMBIGUOUS다. 예전 위치·첫 결과·유사도를 tie-break로 쓰지 않는다.

KMP와 bounded offset ring은 Unicode code point와 UTF-8 byte 위치를 분리한다. BOM을
삭제하거나 NFC/NFD·공백·대소문자를 합치지 않고, grapheme 경계는 host Intl에서 확인한다.
Node/ICU/Unicode/locale을 결과에 기록한다. 원본 anchor는 고치지 않고 별도 observation을
생성하며, 명시적 live match read에서 source를 재검증한다. 의미적 동일성이나 alias/쓰기
권한으로 승격하지 않는다. Linux reader는 private roots/files의 descriptor를 유지해
parent/leaf symlink를 추종하지 않고 bounded regular-file read와 전후 identity를 대조한다.

초기 타입 검사에서 nullable/narrowing 및 callback 인자 타입 오류를 발견했다.
`.usl/local/checks/fragment-types-2262bd46ab554b96a10e8db7000e96a1`에 source snapshots와
실패 로그를 보존한 뒤 명시적인 never-returning 함수/인자 타입으로 수정했다.
`41aada05235c49b2a931953a75f297d1`에서는 검색 22개가 통과했지만 테스트 tuple의
TS2379 두 곳이 남아 readonly tuple로 고쳤다. 이 실행도 source snapshots와 로그가 있다.

관측 수치의 반례 실행 `95906848320f4142a295913e75c241af`에서 **2 FAIL**을 재현했다.
match 예산 중단 시 앞서 제외한 grapheme hit 수가 0으로 사라지고, reader 호출 전에 철회된
예약을 실제 호출 1회로 표시했다. partial counter를 즉시 누적하고 reservation/actual call을
구분하도록 수정했다. 초과 response bytes도 청구하며 실패 후 quota를 초기화하지 않는다.
실패 판본의 코드와 테스트를 artifact store에 보존했다.

`b0adf360646f477596af1ca0f06216f7`에서 전체 타입과 Node 22/24 각각 31개가 통과했다.
최종 `85aae7ff856941cba48583c1a7569d21`은 전체/기록 script 타입·build, Node 24.20.0/22.23.4
각각 **33 PASS**, fail/skip/cancel 0이다. 33개는 계약/검색 26 + 실제 파일 reader 7이다.
삽입·삭제·파일 이동, immutable 원문 부재, overlapping/다른 문서의 동일 quote, astral/한글/
결합문자/emoji/BOM, bytes/revision 변조, 생명주기와 누계 예산, FIFO·symlink·descriptor 정리를
검사했다. 별도 native string-search oracle과 256 KiB 반복 prefix 입력도 검사했다.

같은 실행에서 실제 tarball을 설치하고 `usl/fragment-bindings`, `usl/fragment-local`을 import해
원문/후보 파일 검색→명시적 조각 읽기→철회 후 HOLD까지 두 Node 버전에서 통과했다.
기존 bin·SDK·MCP gate도 PASS다. 이 결과를 HTML/일반 Annotation·JSON-LD·모든 OS/owner
운영 수용으로 확대하지 않는다. CP09 v1을 보존하는 v2 선언/migration과 package 변경을
소비하는 current-source 기록·전체 회귀를 이어서 연결한다.

CP09의 annotation/S37 v2는 source commit `473aa7b7a4eb519b057e9cac332a01ca61702e00`에
고정했다. `ce60b755ceba4d63966a23e599b76adf`에서 타입과 Node 22/24 각각 registry 관련
15개 검사가 통과했고, 원래 74개 v1 정의를 그대로 보존했다. 이 선언은 processor 실행이나
적합성 인증을 수행하지 않는다.

그 뒤 `3a2fe48c8109478c9191e1bdd663d67a`에서 custom clock이 정지한 CPU 검색에 대한
deadline 반례 **1 FAIL**을 재현했다. 1ms 검색 한도에서 예상한 HOLD 대신 MATCHED를 반환했다.
반례 test 전체 시간은 약 326ms였으며 이를 검색 단독 시간 측정으로 사용하지 않는다.
앞의 33/15개 통과를 이 추가 조건의 성공으로 재사용하지 않는다. 실패 소스·테스트·로그를
보존하고 v2 선언도 유지한다. 실제 monotonic 시간 상한을 추가한 구현은 별도 source commit과
v3 선언으로 이어서 검증한다. 현재 이 경계의 수정/전체 회귀는 아직 진행 중이다.

실제 monotonic 경과 시간은 owner/test clock과 별도로 operation 및 lease 상한에 적용했다.
수정 후 `e31e35f682674ef8b123912269bcbca6`에서 타입과 Node 22/24 각각 관련 **49 PASS**를
확인했다. `2dd034ce2a4e4580842d2a49dadfcd44`에서는 CPU deadline와 정지 clock의 실제 lease
만료 두 반례가 각 Node에서 통과했다. 기존 v2를 덮어쓰지 않는 후속 선언을 준비한다.

deadline 보완 source는 `2da34562355c86916884aceaf2a8aec9e15d7a6b`다. 별도
`fragment-deadline-migration.json`으로 registry revision 2→3, annotation/S37 version 2→3을
연결했다. 최초 74개 v1과 v2 정의·source pins·migration을 모두 유지한다. 정의와 실행/권한을
구분하는 `NOT_A_STANDARDS_SUPERSET`, `NOT_ESTABLISHED_BY_REGISTRY` 판정도 유지한다.

최종 집중 `e85fdf0370ea42ea9e27c2b1c7939ca0`에서 전체 타입·build, Node 22/24 각각
**51 PASS**(fragment 35 + versioned 연결 4 + 기존 registry 12), fail/skip/cancel 0이었다.
두 버전의 실제 설치 SDK·bin·MCP gate도 수정된 코드로 PASS했다. 앞의 33/49/51 결과는
겹치므로 합산하지 않는다. 위 실패와 성공 실행에는 해당 source snapshots와 hashes가 있다.
현재 source/package pin을 소비하는 기존 receipt와 전체 회귀는 다음 통합 단계에서 갱신한다.

source/선언 commit `b099511eec3c80e2a5d1afbaa80405a1775db67a` 뒤
`40d16cbd12554407aa7392dd04b1791b`에서 Node 24 native 162개·projection 반례 3개,
native RDF/SHACL 부정 10개, engineering 25개, portable 계약 12개, worktree 51개,
development progress 83개를 실제 재실행하고 해당 current-source 기록을 갱신했다.
engineering/portable RDF와 binding-progress pin 검사도 PASS다. 이전 단위 검사와의
겹침은 합산하지 않으며 각 원래 partial/NOT_RUN 범위는 유지한다.

최종 고정 후보 `3382153507a5beb44e9fb9fca88853dea56a2c89`는 실행
`08ee844ab23a4e5f9ad09740bb1687d7`에서 Node 24.20.0/22.23.4 전체 테스트가 각각
**921 PASS**, fail/skip/cancel/todo 0이었다. test file 동시 수 2개, 각각 236.93/246.83초다.
HEAD와 tracked bytes는 실행 전후 동일했다. 제품 코드·package·타입 설정·설치 gate 소스는
`2da3456` 이후 바뀌지 않았으며, 최종 집중/설치 실행이 남긴 10개 source hash도 현재와 같다.
새 검사 39개(fragment 35 + version 연결 4)를 기존 882개에 더한 전체 범위다.

같은 실행에서 lineage current pin과 RDF/SHACL(193 commits·801 artifacts·1,590 resources·
2,946 links·39,138 triples·부정 29개), worktree/development/engineering/portable current pin,
문서 91개와 archive hash 23개 검사가 PASS했다. broken/absolute filesystem links는 0이다.
이 전체 job은 750초·RAM 4 GiB·disk 1 GiB·private tmpfs 64 MiB 한도로 약 530초에 끝났다.
실패·초안·source snapshots·v2/v3 및 각 실행 비용을 남기며, 전체 표준/모든 OS/운영 owner의
완료로 확대하지 않는다.

### CP10 실제 RDF·JSON-LD·LPG domain 교환

[선택 계약](../docs/STANDARD_INTERCHANGE.md)과 `usl/standard-interchange` SDK를 추가했다.
N3.js 2.13.12·jsonld.js 9.0.0을 고정했으며 기존 USL declaration wrapper와 구별한다.
실제 RDF quad·typed/language literal·default/named graph, source별 blank scope,
LPG namespace·node/relation ID·labels·JSON properties·provenance·n-ary role/ordinal을 다룬다.
빈 graph·미지원 문법·누락될 metadata·해석할 수 없는 domain triple은 위치와 이유를
반환하며 조용히 버리지 않는다. LPG의 `__proto__` 속성도 보존한다.

JSON-LD는 expansion/compaction/flattening/toRDF/fromRDF를 실제 processor로 수행한다.
고정 URL·document bytes·독립 expected policy digest만 loader에 공급하며 nested context도
등록하지 않으면 거부한다. 실제 로컬 HTTP server로 미등록 context의 네트워크 요청이
0회임을 확인했다. duplicate JSON keys·unsafe integer·unknown keyword·@index 손실과
jsonld.js가 누락하는 `__proto__` 키는 명시적 거부다. `fromRDF`의 blank graph `_:` 누락을
좁은 adapter로 보정하고 RDF roundtrip을 다시 대조한다. 내부 RDFC 비교는 CP11의 공개
dataset digest·공식 전체 corpus·최악 입력 인수를 대신하지 않는다.

별도 Node process에 heap flags와 최소 환경을 적용하고 내부 Worker로 parser를 격리한다.
부모의 큰 heap flag가 Worker의 작은 `resourceLimits`를 덮어쓰는 실제 probe를 먼저
확인했다. 시간·입출력·quad·JSON 구조·동시 실행·엔진 수명 누적 예약을 제한하며 실패
후 예약을 환불하거나 자동 retry하지 않는다. V8 heap은 isolate별 한도이고 host RSS
quota가 아니다. 2만 quad fixture는 64 MiB old-generation 설정에서 약 5.57 MB output으로
성공할 수 있었다. 최종 한도 검사는 실제 그보다 작은 4 MiB에서 `OUTPUT_LIMIT`를
관측하고 다음 정상 요청까지 확인한다. 실제 OOM을 유발했다는 주장은 하지 않는다.

[W3C 선택 corpus](../research/standard-interchange/corpus.json)는 RDF 네 문법의 정상/비정상
8개와 JSON-LD 다섯 연산/부정 1개의 6개, 합계 14개다. upstream commit, 원본 bytes와
SHA-256, 공식 manifest의 case 정의와 별도 예상 출력을 보존했다. 총 22개 파일의
원문은 5,768 bytes이며 각 upstream license도 포함한다. 전체 W3C suite나 74개 항목의
표준 준수 완료 판정은 아니다.

실패와 중간 성공은 다음과 같이 보존한다. 각 managed 실행의 artifacts에 당시 source
사본·SHA-256·parent commit·명령·원시 log를 남겼다. 설치 단계만 source 구현 이전이다.

| 실행 ID | 관측과 처리 |
|---|---|
| `4988b06fb6dc47d9b560aadd88410061` | 고정 runtime/types dependency 설치 PASS. 기존 dependency upgrade를 요청하지 않았다. |
| `8e43baab1892479f938cee7a74250897` | 첫 typecheck의 N3 factory overload 오류. quad position별 타입 경계를 수정했다. |
| `cfbb61bf3a9e44d8bf870d16f7d24ad2` | 16개 중 13 PASS/3 FAIL. jsonld.js의 언어 없는 literal은 language 필드를 생략한다. 선택 계약의 빈 language로 변환했다. |
| `da6be2fd066848f1869d4b745db1489d` | 32개 중 31 PASS/1 FAIL. blank graph의 `_:` 누락을 재현하고 데이터셋 대조를 포함해 보완했다. |
| `26c6d4a1f7c84a56af39a37d4c10d657` | worker supervisor 추가 뒤 33개 중 6 PASS/27 FAIL. tsx가 붙인 URL query 때문에 `.ts` 판별이 실패했다. URL pathname으로 수정했다. 데이터 검증 실패로 분류하지 않는다. |
| `fdae04474b3b4f5abce6201f66027afb` | 수정 후 typecheck·33개 집중 검사 PASS. 이후 JSON-LD clone key와 한도 반례를 추가했다. |
| `c0760f03c26c4b0ba77526e436cc7bde` | typecheck/build PASS, 34개 중 33 PASS/1 FAIL. 8 MiB 이내 실제 성공을 실패로 예상한 stress fixture의 가정 오류였다. 4 MiB 초과를 실제 설정하도록 수정했다. 실패 log와 성공 dataset/receipt를 삭제하지 않았다. |
| `517244723d394ae381dbab333cfa32ee` | Node 24/22 각각 34 PASS, 실제 설치 package·SDK·CLI·MCP gate 각각 PASS. 후속 LPG namespace 보완 이전의 근거다. |
| `772c5a2dbf39492f9522a47c78fa2e19` | LPG namespace 포함 최종 기능 검사 Node 24/22 각각 35 PASS, typecheck/build PASS. 이어진 설치 gate는 runner의 64 MiB private tmpfs 상한으로 중단됐다(exit 125). 기능 검사와 중단을 합쳐 전체 PASS로 표시하지 않는다. |
| `70e5a0c0cc6946cbbb8bd3e1c9f4eeea` | 큰 설치 파일을 기존 bulk scratch로 옮겼다. typecheck PASS. npm ci는 cache hit 이후 bulk IO가 길어졌고 runner의 ENTRY_CHURN 계수 중단도 발생했다. 210초 job 종료 시 설치 test는 cancelled 1, PASS 0이었다. 한도를 끄거나 private tmpfs 상한을 늘리지 않았다. |
| `5f96affb89034c1cbf28f9a919e98583` | 최종 typecheck 및 Node 24 실제 설치 package/SDK/CLI/MCP PASS. 설치 test는 307.59초였다. |
| `082320435cbe4443a21035cec068c305` | 같은 소스의 Node 22 실제 설치 package/SDK/CLI/MCP PASS. 설치 test는 307.30초, 2026-11-10 UTC에 종료했다. |

LPG namespace 보완 이후 기능 source 9개 SHA-256은 35개 검사 당시 사본과 대조했다.
이후 변경은 설치 gate의 임시 위치와 bulk 전용 bounded timeout이다. 기본 설치 경로는
기존 180초 test/90초 npm ci를 유지하며, 명시적 bulk 경로는 360초/240초다.
최종 두 설치 gate의 9개 source hash가 현재 파일과 같고, 35개 집중 검사 때의 8개
제품/package/집중-test hash도 같다(변경된 설치-test 파일만 구별했다). 각 Node의
설치 gate는 새 tarball을 실제 `npm ci --omit=dev`로 설치하고 원래 checkout 밖에서
bin·모든 SDK export·MCP를 실행했다. 새 SDK는 RDF literal `"01"`과 JSON-LD 왕복,
부모 heap flag에 영향을 받지 않는 실제 processor heap도 검사했다.

CP10 관련 managed 실행 12개의 누계는 **1,451.61초**다. 단계별 실패·재시도 비용을
합산했으며, 최종 각 job은 450초·RAM 4 GiB·disk 1 GiB·private tmpfs 64 MiB 이내에서
종료했다. 모든 owned group에 살아 있는 process가 없고 admission lease도 0이었다.
과거 종료 신호가 남긴 `failed` scope 상태는 지우지 않았고, 빈 cgroup을 별도로 확인했다.
문서 92개·archive hash 23개·깨진 링크/절대 filesystem 링크 0과 자체 변경의 diff
whitespace 검사는 PASS다. 전체 staged whitespace 검사는 upstream JSON-LD LICENSE의
trailing space·마지막 빈 줄 2건을 보고했다. source hash를 보존하려고 원문을 고치지
않았으며, 이 원문 파일만 제외한 자체 변경 검사와 구별한다.

2026-11-10에는 이 구현의 Git source pin을 새 standard profile version에 연결했다.
`assessment:rdf-model`, `assessment:rdf-syntax`, `assessment:jsonld-processing`,
`assessment:lpg`, `assessment:nary`, `technology:S09`의 v2는 processor commit
`83b89170a9988a7ab9b7a25ff5f8ca86f292dc4f`와 정확한 runtime/evidence blob을 가리킨다.
기존 78개 정의·원래 74개 ID·CP08 이력을 보존한 revision 4이며 정의는 총 84개다.
원래 JSON-LD declaration export는 v1로 남는다. 새 LOCAL_CONTRACT edition은 기존
RDF 명세나 ISO abstract를 전문 접근/전체 conformance로 승격하지 않는다.

`PINNED_CONTEXT_PROCESSOR`와 연산 목록을 명시한 경우에만 `contextLoading: PINNED`를
선택할 수 있다. 네트워크 `REMOTE`는 계속 HOLD이고, 실제 processor는 독립 context
policy digest를 다시 검사한다. 초기·CP08·CP10 이력/변조 검사와 실제 선택→processor
호출을 포함한 **21개가 Node 24/22 각각 PASS**했다. 실행
`21d3d7b358b44d9eb8e69fa169ff022e`에 당시 source 사본·hash·명령·TAP를 보존했다.
project typecheck, recorder의 strict typecheck, build도 PASS다. compiled SDK에서도
Node 24.20.0/22.23.4 각각 PINNED 선택 일치·REMOTE HOLD·authority NOT_GRANTED를
대조했다. registry 선언 자체의 execution/conformance 상태는 NOT_RUN/NOT_ESTABLISHED를
유지하며, 위 실제 검사와 구별한다. 기존 migration 덮어쓰기는 거부했다.
이 변경으로 package/code를 소비하는 기존 native/engineering/portable/lineage의 current
pin 갱신과 새 전체 회귀가 필요하다. 이전 921 PASS는 CP08 고정 후보의 역사적 결과이며
이번 변경의 전체 회귀로 옮기지 않는다. CP11 및 나머지 미완료 작업은 계속 남아 있다.

후속 통합 준비는 source commit `396b1d1cf3a3d9776df5b29903ac9df8293e26a1`에서 실행했다.
`d64155ea4195442d9c281c9b1fed5e8a`의 native **162 PASS**, projection **3 PASS**,
native RDF/SHACL·부정 **10개**, engineering **25 PASS**, portable **12 PASS**를
현재 receipt에 연결했다. worktree **51개**도 실제 통과했지만 뒤의 RDF 단계에서
시스템 Python의 `rdflib` 부재로 job이 실패했다. 그 실패와 원시 TAP는 보존했다.

`49a4f8971d68469db9cf3b432a1da8af`에서는 고정 requirements의 offline uv 환경으로
이미 생성한 worktree receipt/trace를 검사해 PASS했다. 같은 51개 테스트를 불필요하게
다시 실행하지 않았다. 이어 development **83 PASS**, engineering RDF/SHACL·부정
3개, portable competency 8개·부정 11개, binding current pin과 문서 검사가 통과했다.
이 숫자들은 겹치므로 합산하지 않는다. 원래 portability·futureChecks·P11/P12의
미완료 범위와 historical source/계획 상태는 유지한다. 전체 회귀 후보는 이 갱신을
커밋하고 lineage를 다시 고정한 뒤 선정한다.

최종 통합 후보는 `d0f9355a29a1ae227c31ec89796b6a02c2631942`다. 실행
`6f5657d123704bf0980b56f3caa29c1a`에서 `test/*.test.ts` 127개 파일의 **961개**가
Node 24.20.0/22.23.4 각각 PASS했다(fail/cancel/skip/todo 0, 292.18/307.33초).
이전 921개에 CP10 35개·profile 연결 5개가 더해진 범위이며 설치 integration gate는
앞서 기록한 별도 실행이다. 검사 전후 HEAD와 전체 tracked/untracked 상태가 같았다.

같은 job에서 lineage `--check-current`, 독립 RDF/SHACL과 부정 변조 **29개**,
worktree/development/engineering/portable current pin, 문서·archive 검사가 PASS했다.
lineage snapshot은 199 commits·834 artifacts·1,629 resources·3,018 links·40,131 RDF
triples를 포함한다. 문서 92개·archive hash 23개, broken/absolute filesystem link 0이다.
전체 job은 1,000초 상한·RAM 4 GiB·disk 1 GiB·private tmpfs 64 MiB에서 649.37초에
종료했다. 이번 profile/통합 단계 4개 managed 실행의 누계는 **846.22초**이고,
이전 CP10 구현/설치 단계와 합친 누계는 **2,297.83초**다. 환경 실패도 누계에서 빼지 않았다.
이후 변경은 이 결과와 최신 lineage projection을 연결하는 기록이며 제품 코드는 바꾸지 않는다.
이 결과는 CP11·OS/실기기·운영 owner·전체 표준의 미완료를 완료로 바꾸지 않는다.

### CP11 RDFC canonical digest와 자원 예산

[canonical digest SDK](../docs/RDF_CANONICAL_DIGEST.md)는 제공된 UTF-8 text의 raw hash,
기존 `contractDigest`로 계산한 입력 해석 계약, canonical N-Quads의 dataset hash를
서로 다른 필드와 algorithm ID로 반환한다. 기존 contractDigest 구현은 변경하지 않았다.
dataset digest는 RDF dataset 표현에 관한 결과이며 OWL 의미 동등성·실세계 자원 정체성·
접근 권한의 증명이 아니다. 성공한 빈 N-Quads와 입력 부재/오류를 구별하며 실패에는
canonical text나 dataset digest를 넣지 않는다.

`rdf-canonize@5.0.0`을 직접 고정하고 SHA-256/SHA-384 내부 hash, 원래 blank label의
canonical ID mapping, scoped CP10 dataset과 고정 context JSON-LD 경로를 연결했다.
quad·blank-node·deep-iteration·UTF-8 byte·출력·시간·heap·요청 누적 예약을 제한한다.
JSON-LD와 canonicalization은 같은 전체 deadline을 사용하고, 실패 뒤 예약을 환불하지
않는다. Worker 내부 heap 설정과 process 종료를 검사했으며 전체 host RSS quota나
모든 OS의 process containment를 증명했다는 주장은 하지 않는다.

공식 [RDFC corpus](../research/rdf-canonicalization/corpus.json)는 W3C commit
`15619df2fda7a4ca88308733789b6774517f9638`의 **86개 전체 항목**이다. Evaluation 64개,
issued-map 21개, 부정 clique 1개와 원문/예상 결과/라이선스 152개 파일(77,831 bytes)을
고정했다. high-complexity positive 044/045/046과 SHA-384 075도 제외하지 않았다.

별도 반례에서 upstream 5.0.0의 UTF-16 기본 정렬이 Recommendation의 Unicode
code-point 순서와 달랐다. `U+E000`/`U+10000` literal의 최종 quad 순서와 blank node의
first-degree hash 두 지점을 보완했다. 독립 SHA-256 vector는 x의 올바른 first-degree
hash `a16f1d7a21ede2aee2661cb5d3ffba531a7b5814896bba25dcdcc1f3e97a63fe`,
UTF-16 순서의 hash `61fdbb524504e845e86fb8a865ef3be71b227431df2afa3050c2fb5bfad1c930`,
anchor4의 hash `98d664ef7e71f129b5dc842635027f5c06d8e40e4730aed636a41e101a5de206`다.
따라서 올바른 issued map에서 anchor4가 x보다 먼저 와야 한다. version-pinned adapter가
이를 검사하며 설치 dependency나 global prototype은 수정하지 않았다. BSD-3-Clause
고지와 라이선스를 보존했다.

실제 실패도 보존한다.

| 근거 | 관측과 처리 |
|---|---|
| `328ec2f9d1d94441950386ec3b560a1a` | 고정 dependency 연결 PASS. 기존 transitive 5.0.0을 직접 dependency로 명시했다. |
| `.usl/local/checks/rdfc-types-0fd2500c440a4090b5014f57b740dd07` | 제한된 read-only typecheck의 N3 DirectionalLanguage 타입 오류. 이 profile에서 미지원인 direction 입력을 명시적으로 거부하도록 수정했다. 당시 소스와 log를 보존했다. |
| `b945a9cac9f8481a9f7b2611923f2247` | typecheck PASS, 98개 중 1 PASS/97 FAIL. source worker의 namespaced URL로 만든 CJS require가 `node:crypto?tsx-namespace=...`를 파일로 열려 했다. 실제 filename을 기준으로 require하도록 수정하고 작은 loader probe에서 확인했다. |
| `4297be7993ba4febb7588a985ceaf1e9` | typecheck PASS, 98개 중 96 PASS/2 FAIL. 공식 060c/060m의 NBSP IRI를 공유 모델의 `\\s` 검사가 잘못 거부했다. ASCII 공백 금지를 유지하며 유효한 비ASCII IRI 문자를 보존하도록 수정했다. |
| `2092ac8381b2413ba7bd0face1225d70` | 수정 후 Node 24/22 각각 **135 PASS**, fail/cancel/skip/todo 0. CP11 98개(공식 86개 포함), CP10 37개이며 typecheck/build도 PASS다. |
| `2570df01f273425385da31f93bfff27f` | 최종 typecheck 및 Node 24 실제 설치 gate PASS(477.96초). 이어 Node 22 검사 도중 900초 job 종료 신호를 받았다. 이 실행의 Node 22는 완료/PASS로 집계하지 않는다. |
| `c24f0dec585048e2ac6b50d5d52719f0` | 같은 소스의 Node 22만 600초 별도 job으로 실행해 설치 gate PASS(505.97초). job exit 0과 종료 receipt까지 확인했다. |

공유 CP10 context 문서는 UTF-16 길이만으로 byte 한도를 확인하던 부분도 실제 UTF-8
byte 검사로 보완했다. 한국어 45,000자가 문자 한도 이내이면서 128 KiB를 넘는 반례와
더 작은 정상 입력을 검사했다. 원문 Unicode IRI는 읽기·쓰기 후에도 동일했다.
정상 고복잡도 공식 사례는 성공했고, 부정 clique는 `CANONICALIZATION_BUDGET`으로
종료했다. source/policy 변경·네트워크 fallback·부재 입력·별도 blank scope의 병합·
부분 hash 성공을 검사했다. 자원 admission에서 실행 없이 거부/만료된 요청도 있었으며,
그때 이전 961개 회귀를 이번 변경의 PASS로 사용하지 않았다.

실제 tarball 설치 후 두 Node 버전에서 새 SDK의 raw/canonical digest 구분, blank-label
불변성, 실제 heap 설정, 모든 공개 export·CLI·MCP를 검사했다. adapter의 BSD license가
tarball에 포함되는지도 확인했다. 마지막 설치 실행들의 11개 source hash와 현재 파일이
같고, 135개 집중 실행의 10개 제품/package/test hash도 같다(뒤에 추가한 설치-test의
license assertion은 구별했다). 기존 dependency version은 바꾸지 않았다.

이번 CP11 관련 managed 실행 6개의 누계는 **1,992.72초**다. 완료한 job의 기록상
admission 대기 합계는 **300.06초**이며, 별도로 실행되지 않은 두 요청의 대기 설정은
60초와 300초였다. 이 요청들을 테스트 실행으로 집계하지 않는다. bulk의 ENTRY_CHURN
집계 대기와 Node 22 중단도 보존하며 실패 비용을 새 시도에서 초기화하지 않았다.
원문/예상 결과/license 152개는 Git index에서도 source SHA-256과 같았다. 전체 staged
whitespace 검사에는 원문 W3C LICENSE의 trailing space·마지막 빈 줄 2건이 남는다.
원문 bytes를 바꾸지 않고 그 파일만 제외한 자체 변경 검사는 PASS로 구별한다.

새 CP11 profile와 공유 모델 보완을 반영한 CP10 후속 version, current-source receipt,
새 전체 회귀는 다음 단계다. 기존 v2 정의·이전 961개 전체 회귀는 역사적 증거로 유지한다.

CP10 공유 모델 보완은 source `b87146693867c2f81f172db2969b7af421afc3b5`를 가리키는
6개 v3와 `interchange-unicode-migration.json`으로 연결했다. revision 5에는 정의 90개와
active ID 74개가 있고 기존 84개 정의를 유지한다. 실행
`3bb07b190e6148d398e31c49a8fc67e1`에서 project typecheck와 CP10 profile 검사 6개가
PASS했다. recorder는 현재 runtime이 바뀐 뒤에도 기존 migration을 덮어쓰려는 요청을
가장 먼저 거부한다. Node 22 및 CP11 새 profile을 포함한 전체 registry 검사는 뒤에서
합쳐 수행하며, 이 초기 검사 결과를 그 실행으로 대신하지 않는다.

CP11은 `assessment:rdfc`와 `technology:S39`의 v2, source
`813dc3f2b361930921e1613d1aaea2bb381fd384`로 연결했다. revision 6은 이전 정의 90개를
모두 보존한 정의 92개·active ID 74개다. 공식 corpus의 input/result/license 152개를
manifest를 통해 pin하고, recorder가 전체 포함 여부·regular Git blob·각 bytes를
확인한다. 선언 선택은 실행/권한/의미 추론을 부여하지 않으며 JSON-LD에만 고정
context 연산을 허용한다. source/contract/dataset digest 역할을 바꾸지 않는다.

새 통합 registry 묶음(기존 22개 + CP11 5개)은 아래 admission에서 **실행되지 않았다**.
세 번 모두 300초 대기가 만료됐고 명령이 시작되지 않았다. 동일 검사를 유지하면서
RAM 예약만 검사 규모에 맞춰 줄였으며 host slot/메모리 정책을 바꾸지 않았다.

| request | 요청 RAM | 결과 |
|---|---:|---|
| `d2f200809fe04f88b72ec9045b1b43fe` | 4 GiB | memory-reserve/cpu-load 대기, NOT_STARTED |
| `7a838e2643df431c997fefc16be0028f` | 2 GiB | 앞선 eligible 요청 대기, NOT_STARTED |
| `0450788dd6bc442fa46444404befccf6` | 1 GiB | 앞선 eligible 요청 대기, NOT_STARTED |

작은 read-only 이력 검사에서는 CP10 v3·CP11 migration 재생과 원래 74개 baseline
보존을 확인했다(`.usl/local/checks/rdfc-history-b293d7704d0d43d9a4062712d725f663`).
변경된 recorder 2개와 registry test 2개의 strict/noEmit 타입 검사도 PASS다
(`.usl/local/checks/rdfc-registry-types-e77c1cd2176d41eda12bf9005ed2a20f`). 이 검사들은
processor 실행 검사를 우회한 것이 아니며 runtime/conformance PASS로 집계하지 않는다.
새 27개 Node 22/24 실행, dependent current-source receipt 갱신과 전체 회귀가 남아 있다.

다음 continuation에서도 request `e75baa0ac7e3489aa8010af8e28cb1df`의 300초 대기가
만료되어 27개 검사는 NOT_STARTED였다. read-only scheduler 관측에서 가용 메모리
12,078,161,920 bytes가 최소 여유 기준 12,884,901,888 bytes보다 작았고, 앞선 eligible
요청의 supervisor가 실제 LIVE process임을 확인했다. 오래된 상태 파일로 추정해
다른 요청을 지우거나 host 기준을 낮추지 않았다.

독립 CP18 준비에서는 [직접 backend probe](../research/graph-engine-adapter/probe.py)와
[관측](../research/graph-engine-adapter/observations.json)을 추가했다. 작은 메모리 fixture에서
RDFLib 7.6.0·pySHACL 0.40.1·owlrl 7.6.2의 literal normalization, default/named graph
분리, ASK/SELECT/CONSTRUCT, parser의 SERVICE/LOAD 구분, SHACL severity 옵션,
RDFS/OWL-RL 선택 규칙 및 fixture-only update 효과를 실제 확인했다. 이 짧은 read-only
probe는 관리형 실행 검사를 대신하지 않으며 owner adapter와 live endpoint 접근은
NOT_IMPLEMENTED/NOT_ATTEMPTED다. 전체 CP18 범위와 후속 계약은
[연동 준비 문서](../docs/GRAPH_ENGINE_ADAPTER.md)에 남겼다.

host headroom이 회복된 뒤 `b0b4a98dd21b4542b31862b8e93600c8`에서 변경 파일 strict
typecheck와 같은 registry **27개가 Node 24/22 각각 PASS**했다(fail/cancel/skip/todo 0).
검사 범위는 줄이지 않았고 1 GiB RAM·disk 1 GiB·private tmpfs 64 MiB·240초 job 한도로
88.34초에 종료했다. 입장 허용 전의 요청을 PASS로 바꾸지 않고 이 후속 실행을 별도로
기록한다. CP18의 direct backend probe는 15개 관측 PASS이며 owner adapter 구현·
direct-versus-USL 인수 완료를 뜻하지 않는다. 다음은 current-source 기록과 전체 회귀다.

`bc8c1144e1a24a988663ae6590ed3733`에서는 source
`c1a95ab6cd7a422dae02f3e5eeff9b85a7781f3a` 기준 current-source 기록을 다시 실행했다.
native 162개·projection 3개, engineering 25개, portable 12개, worktree 51개,
development 83개와 각 RDF/SHACL·binding·문서 검사가 PASS했다. 겹치는 검사 수는
합산하지 않는다. worktree와 development 모두 고정 offline Python 환경을 사용했고,
원래 계획의 미완료 상태나 OS/실기기/운영 owner 인수를 바꿔 쓰지 않았다.

최종 CP11 통합 후보 `935c7cbc2954f73e739734b9f59de7a0f7eb27e3`를 실행
`811f209fcd8d4bd4a38111ec01a75399`에서 고정해 검사했다. `test/*.test.ts` 129개 파일의
**1,067개가 Node 24.20.0/22.23.4 각각 PASS**했다(fail/cancel/skip/todo 0,
341.61/360.97초). 이전 961개에 CP11 98개, 공유 모델 2개, profile 6개가 추가된
범위다. 별도 설치 gate와 CP18의 직접 Python probe를 이 숫자에 합산하지 않는다.
각 단계 전후 HEAD와 `git status --porcelain --untracked-files=all` 결과가 같았다.
ignored 실행 산출물은 이 Git 상태 대조의 범위 밖이다.

같은 job에서 current lineage, 독립 RDF/SHACL·부정 변조 **29개**, worktree/development/
engineering/portable source pin과 문서 검사가 PASS했다. snapshot은 207 commits,
1,002 artifacts, 1,805 resources, 3,362 links, 44,803 RDF triples다. 문서 94개와
archive hash 23개, broken/absolute filesystem link 0도 확인했다.
전체 job은 1,200초·RAM 4 GiB·disk 1 GiB·private tmpfs 64 MiB 한도에서 769.41초에
종료했다. profile/통합 단계의 실행된 4개 job 누계는 **1,033.92초**, 이전 CP11
구현/설치 job까지 합친 실행 누계는 **3,026.63초**다. admission 미실행/대기는 앞의
별도 기록대로 유지한다. 이후 변경은 결과 기록과 lineage projection이며 제품 코드는
변경하지 않는다. CP18 실제 owner adapter와 다른 미완료 항목은 계속 남아 있다.

## 2026-11-10 CP18 owner graph-engine 구현·검증

[SDK와 backend 계약](../docs/GRAPH_ENGINE_ADAPTER.md)을 구현했다.
등록 owner가 snapshot 읽기·전달·갱신을 각각 승인하고, RDFLib worker는 UPDATE에서도
owner 저장소를 직접 바꾸지 않고 proposal만 만든다. 실제 fixture owner의 원자 CAS와
operation ID를 대조하며, commit 시작 뒤 응답 유실은 UNKNOWN으로 보존한다.
명시적인 owner record 조회 전에는 같은 dataset의 다음 쓰기를 허용하지 않는다.

ASK/SELECT/CONSTRUCT/DESCRIBE·SHACL report/severity·선택 RDFS/OWL-RL·UPDATE를
직접 엔진과 USL 경유 실행으로 대조했다. typed literal의 `01`, 원본 blank scope,
기본/명명 그래프, 빈 명명 그래프를 보존한다. SERVICE SILENT·LOAD·미등록 FROM과
shape import/JS/외부 SPARQL은 실행 전에 거부한다. 실제 localhost endpoint의 호출은
0이었다. 이 비교는 선택 backend와 adapter의 일치 검사이며 독립 표준 suite가 아니다.

실행은 parent `7e2286d9d1fbc58fabc3eadc98e851bb3bba41d4`에 대한 작업 소스로 시작했다.
각 관리형 run은 실행 전 소스 사본·SHA-256·parent와 TAP/타입 로그를 보존한다.
공통 label은 `usl-loop-pending-checks`이며 아래 ID의 managed artifact와 receipt가 근거다.
실패한 실행을 후속 PASS로 덮어쓰지 않는다.

| Run ID | 관측 및 수정 |
|---|---|
| `db8e1b40cf87494da5a250e781cea016` | 계약 9 PASS, TypeScript narrowing 실패. never-returning helper 선언을 수정했다. |
| `cdcdf93d77d347a19f4e5a21d8cc5096` | 계약 10 PASS, 실제 backend 8 FAIL (`SPAWN_ERROR`). 임시 uv 환경에서 얻은 Python 경로를 환경 종료 뒤 사용했다. 환경 holder를 두어 수명을 검사 전체와 맞췄다. |
| `1af5580715404f199a34f7d7c8f48f57` | 11 PASS / 7 FAIL. 남은 CPU 예산의 소수점 때문에 `INVALID_LIMITS`, SPARQL default graph union 때문에 UPDATE `ENGINE_ERROR`가 발생했다. 남은 CPU는 내림하고 query/update의 기본 그래프 정책을 명시했다. |
| `f7f36d8117e444e3a6bc583d74a79e73` | 16 PASS / 2 FAIL. RDFLib graphs/contexts가 주입한 빈 sentinel graph 때문에 canonical 비교가 거부됐다. 실제 store context를 열거하는 private dataset을 적용했다. |
| `4b07f79bd01f4f4499ea07882f7641c5` | Node 24: 25 PASS, 타입 PASS. 실제 backend·자원 제한·갱신 유실/충돌·빈 그래프 보존과 계약 반례를 포함한다. |
| `56ebb01b984346a3bfaad4c88f3b05f2` | Node 22: 같은 25 PASS, 타입·배포 build PASS. owlrl도 requirements에 명시적으로 고정했다. |
| `6adf02c7925e4253b9a4377b271c830c` | 타입·Node 24 확장 26 PASS. 실제 설치 gate는 `npm ci` 단계와 반복 ENTRY_CHURN 일시 정지 뒤 360초 test timeout(최종 TAP 약 490초), 1 cancelled·0 PASS. 중단 여부 확인 시 이미 종료돼 별도 signal은 보내지 않았다. 이 실행 중 발견한 worker 파일 읽기 상한과 잔여 deadline 보완은 다음 소스로 분리한다. |
| `10904dfa811c4b5680e6bfa2d361bf36` | 최종 소스: Node 22/24 각각 **26 PASS**, 실패·skip·cancel 0. 타입·build·실제 tarball 생성 후 worker 원본 바이트와 모든 export JS/declaration 포함 검사 PASS. 실제 tarball 설치 gate를 대신하는 결과는 아니다. |

LPG/GQL 경로는 별도로 등록한 engine의 typed table/graph/update **계약 fixture**를
검사한다. 실제 GQL parser/processor를 구현하거나 전체 GQL 지원을 주장하지 않는다.
Worker CPU는 Linux RLIMIT_CPU와 정확한 사후 측정, 주소 공간은 RLIMIT_AS,
시간·출력·취소는 부모 process transport로 제한한다. Python audit hook은 OS sandbox가
아니며, 신뢰한 callback의 동기 CPU를 JavaScript timeout으로 강제 중단할 수 있다는
주장도 하지 않는다. 원격/운영 owner·다른 OS 검증과 CP20 독립 suite는 아직 별도다.

`82a17e2` 구현 단위를 마칠 때 실제 설치 gate·CP18 registry 연결·current-source receipt
갱신과 전체 회귀는 아직 완료하지 않았다. 앞의 1,067개 전체 PASS는 명시된 이전 후보의 근거다.
설치 시간 상한을 늘려 성공으로 바꾸거나 반복 pause를 무시하지 않았다. 다음 단계는
독립적으로 가능한 CP18 source/profile 연결 후, 새 진전 근거가 있을 때 설치 검사를
재개하는 것이다. CI에는 명시한 Python 환경을 넘기고 worker 변경/64 KiB 초과 거부를
설치 소비자 검사에 추가했지만, 그 새 설치 경계 검사는 아직 NOT_RUN이다.

후속 CP18 registry 연결은 `82a17e2e5febe0c9010d20b5479f872ed7d0583e`의 runtime source를
고정한 7개 v2로 추가했다. `DELEGATED_OWNER_RUNTIME`/`REGISTERED_OWNER_ENGINE`을
별도로 선언하고 일치 결과는 `DELEGATION_REQUIRED`, 권한은 `NOT_GRANTED`로 유지한다.
기존 fixture-only v1은 바꾸지 않고 그 runtime 거부 반례도 역사적 선택으로 계속 검사한다.
`assessment:sparql-results`의 범위는 typed USL 결과이며 표준 Results JSON/XML/CSV/TSV
직렬화가 아니다. GQL 실제 엔진은 UNSUPPORTED로 남는다.

관리형 `6210bfc92f01485c890b22e58f286fa7`에서 변경 파일 strict 타입 검사와 기존
CP08/10/11 이력까지 포함한 registry **31개가 Node 24/22 각각 PASS**했다. 과거 92개
정의·74개 active ID 보존, runtime/source/evidence Git blob pin, 잘못된 native 분류,
무권한 선언 확대, migration 재생/덮어쓰기 거부를 확인했다. 새 registry는 revision 7,
정의 99개다. 이 단계는 실제 backend 실행이나 설치 gate 재검사를 수행하지 않았다.

현재 소스 기록은 `c5e0acc4f5918caf22f49ddcf190d30bf3d0f58f`에서 관리형
`7ee3e52f589c456aaf7558433f5241d6`으로 실제 재실행해 갱신했다. admission은 선행 요청과
CPU 부하로 120초 대기했으며 실행된 14단계는 PASS했다: 전체 타입·build, native 162개,
projection 3개·RDF 반례 10개, engineering 25개, portable 12개, 작업트리 51개,
개발 진행 83개와 RDF/SHACL·binding/doc 검사다. 묶음의 중복을 합산하지 않는다.

그 뒤 commit 대기 fixture가 20ms 안에 commit을 시작한다고 가정하던 부분을 없애고,
실제 commit 진입을 관측한 뒤 abort하도록 변경했다. 순수 timeout fixture에는 500ms를
주어 검사 시작 전 스케줄 지연과 미해결 callback 자체를 구별한다. 이는 제품 한도를
늘린 변경이 아니다. 이 **후속 fixture의 재검사** 요청 `353d551085fc4bfabca160ab305ecffe`는
공유 슬롯 포화로 180초 admission deadline에 거부(exit 125)됐으며 명령은 시작되지 않았다.
따라서 이 변경에 대한 새 PASS를 기록하지 않는다. Linux 전체 검사의 명시적 Python
환경 설정도 README에 추가했다. 현재 source 이력 projection을 갱신한 뒤 고정 후보의
전체 Node 22/24 회귀에서 fixture까지 확인해야 한다. 설치 gate timeout은 계속 미해결이다.




## 2026-11-09 Lean 안정화·B4 Linux 코어 인수 완료

**판정: B4의 Linux Node 22/24 코어 인수 범위를 완료했다.** 검증한 구현 후보는
`e62640a5687e49364140061632c699005c5df30e`다. 검사 시작·종료 시 tracked bytes가
그 commit과 같은지 확인했다. 이후 변경은 실행 안내·이 기록·개발 이력이다.
아래 2026-11-06 실패와 영수증은 당시 판본의 기록으로 그대로 보존한다.
이 절은 SECONDARY_AI 실행 평가이며 제품 전체·다른 OS·원격 서비스의 완료 선언이 아니다.

### 재현한 원인과 수정

- `lake env /usr/bin/true`는 0.29초에 끝났다. 반면 기존 `import Lean`을 사용하는
  export는 30초 추적 동안 11,023회 `read`를 수행했고, NFS toolchain 파일 읽기에
  합계 약 19.1초가 관측됐다. worker 1/2 모두 timeout이었다.
- [Export.lean](../lean/Usl/Export.lean)을 필요한 elaboration·pretty printer·공리 수집
  모듈 import로 좁혔다. 같은 환경의 수정된 Connections 실행은 strace 포함 3.35초에
  끝났고, 그 입력에 `import Lean`만 다시 추가한 대조 실행은 30초에 timeout이었다.
  이것은 해당 환경의 import I/O 병목 근거이며 모든 host의 지연 원인을 단정하지 않는다.
- [Lean 실행 경계](../src/integrations/lean4.ts)는 기존 [공통 프로세스 실행기](../src/cli-process.ts)를
  사용한다. timeout·취소·출력 초과에서 POSIX 프로세스 그룹을 종료하며, stdout/stderr
  합계 예산과 엄격한 UTF-8을 검사한다. 기본 30초·1 MiB, 54개 정리·허용 공리·444건 대조는 유지했다.
- [신규 회귀](../test/lean4.test.ts)는 수정 전 잘못된 UTF-8 수용, timeout 뒤 자식 생존,
  취소 뒤 자식 생존으로 **3 FAIL**했다. 수정 후 기존 process 검사와 합쳐 **15 PASS**다.
  실제 Lean 통합은 먼저 **3회 연속 4/4 PASS**했고, 고정 후보의 두 Node 버전에서도 각각 통과했다.

### 같은 후보의 결과

| 검사 | 결과 |
|---|---|
| Node 24.20.0 전체 TS | **661 PASS**, fail/skip/cancel/todo 0; 173.35초 |
| Node 22.23.4 전체 TS | **661 PASS**, fail/skip/cancel/todo 0; 179.89초 |
| 타입·빌드 | PASS |
| 실제 tarball 설치 bin·모든 SDK export·MCP | Node 22/24 각각 PASS |
| Lean 4.33.1 | 고정 cwd 빌드 PASS; Node 22/24 각각 **4 PASS**, 실패·skip 0 |
| 독립 RDF/SHACL | 선언 2개 부정 사례·native type 충돌, engineering 3개 부정 사례, PT01 질의 8·부정 사례 11 PASS |
| 기능 인수 계획·기존 구조 | Python **24 PASS**, 계획의 독립 RDF/질의 검사 PASS, architecture 부정 사례 **18 PASS** |
| Git 출처·이력 | Python **14 PASS**; 원래 blob·replace 방어·서로 다른 authored/committed 시각·부모 확인 |
| 문서·기존 artifact pin | 문서 링크/보존 hash, engineering/portable/architecture 일치 검사 PASS |

초기 B4 묶음의 **전체 exit는 1**이었다. 루트의 `lake --dir lean build`에서 elan이
저장소의 4.33.1 대신 기본 4.35.0 설치를 시도해 해당 명령이 60초 한도에서 종료됐다.
그 실패를 PASS로 덮지 않았다. `(cd lean && lake build)`로 고쳐 같은 후보에서 버전·빌드
(0.25초) 및 두 Node의 Lean 4/4를 다시 검증했다. 이 시도가 만든 미완료 4.35 임시
toolchain만 elan의 uninstall로 정리했으며 기존 toolchain과 기본 설정은 유지했다.
보충 실행은 exit 0이다. 한 보충 Node 22 호출은 외부 명령 wall time 109.84초, 내부 TAP
12.73초였으며 두 시간을 같은 Lean 실행 지연으로 합치지 않는다. 그 외부 대기의 원인은 미확정이다.

### 코어 14개 인수 명세와 실행 근거

ID 접두사는 `urn:usl:functional-assurance:case:`다. 아래 각 행은 `positive`와
`adversarial` **두 ID**를 매핑하므로 총 14개다. 모두 위 후보의 전체 TS 또는 명시한
별도 검사에서 실행됐다. 원래 계획 JSON의 NOT_RUN은 당시 명세로 보존한다.

| ID의 요구 부분 | positive 근거 | adversarial 근거 |
|---|---|---|
| `semantics` | [code 왕복](../test/code.test.ts), [8쌍 관측](../test/pierce.test.ts), [resource graph](../test/resource-graph.test.ts), [property graph](../test/property-graph.test.ts) | 같은 graph 검사와 [navigation](../test/navigation.test.ts)의 dangling·역할·별칭·예산 검사 |
| `read-boundaries` | [resolver](../test/resolve.test.ts), [observation](../test/observation.test.ts), [파일 읽기](../test/bounded-read.test.ts) | [permissions](../test/permissions.test.ts), [관측 경계](../test/observation-boundaries.test.ts), [HTTP 정리](../test/native-http.test.ts), Lean 취소/timeout; SHA-256 Git 복원은 기존 portable Git 회귀에 포함 |
| `provenance` | [Git 이력 14개](../scripts/test_lineage_coverage.py), resolver commit/file/line pin | 같은 이력 검사·[위조 관측](../test/observation-validation.test.ts)·Git replace/환경/hex ref 거부 |
| `adapt-parity` | [source/property/resource/federation 대조](../test/cli-adapter-parity.test.ts) | 같은 검사와 [compact](../test/compact.test.ts)의 malformed/budget/cache invalidation |
| `stdin` | [file/stdin 동등성·경계·다중 바이트](../test/cli-stdin.test.ts) | 같은 검사의 EOF deadline·오류·초과·invalid UTF-8·실행 명령 거부 |
| `package-bin` | [두 Node의 실제 설치 검사](../test/cli-package-bin.integration.ts): 이동 cwd의 bin·SDK·MCP | 같은 gate의 shebang/export/declaration/설치 realpath·잘못된 명령 exit/stdout assertion |
| `release-evidence` | 위 두 runtime 전체 회귀·빌드·Lean·RDF/SHACL·아래 고정 workload 측정 | 실제 실패 및 수정 전 3 FAIL 보존, source pin/위조/구조 mutation 검사, OS·증명·측정 범위 분리 |

### 고정 CLI workload와 비용

[측정 스크립트](../scripts/benchmark-core-cli.py)는 기존 5,307-byte resource fixture의
`adapt --operation context --compact --stats`를 새 Node 프로세스로 순차 실행한다.
예열 1회를 제외한 20회, nearest-rank p50/p95이며 `/proc`의 RSS·프로세스 수를 10ms마다 샘플링한다.

| runtime | 지연 p50 / p95 | stdout / stderr bytes | 샘플 peak RSS p95 | 샘플 peak process p95 |
|---|---|---|---|---|
| Node 24.20.0 | 550.00 / 573.17 ms | 22,330 / 79 | 117.90 MiB | 1 |
| Node 22.23.4 | 608.68 / 680.55 ms | 22,330 / 79 | 99.16 MiB | 1 |

관측 overhead를 포함한 작은 warm-cache 로컬 fixture다. 짧은 peak를 놓칠 수 있고,
heap·cold-cache·운영 부하·다른 OS의 SLO나 운영 효능으로 일반화하지 않는다.
주 실행은 **512 MiB disk + 64 MiB memory scratch**, RAM 2 GiB,
wall 1,200초의 기존 runner 한도 안에서 약 528초에 종료됐다. 원시 로그는 commit하지 않았다.

관리형 artifact 실행 ID: 초기 재현 `c96ea7f429304a668825916a2f26708a`(중단),
syscall 추적 `4a7a33adc27b48cd8b4570a9c0656cf8`, import 수정 `da898239aef2464799be477280e5ab13`,
수정 전 반례 `c12a4b9d63a84efb98106ba928880c98`(3 FAIL), 수정 후 반복 `42460dc725284f45a9ad1ab510f9cd3d`,
import 대조 `7b03ff24ccd3402893891972f205a5d0`, 주 인수 `53dfb819527a40c284830429a0df1010`(명령 실패 포함),
고정 toolchain 보충 `126fc81fee1349ff8be1ec49fadbedb7`(PASS).
두 인수 실행의 `summary.json`은 명령·cwd(보충)·exit·시간·각 로그 hash를 담고,
SHA-256은 각각 `c98f630162c058012b814ffe6b3056da7d2fd4ba383558f3d72d56b1f16ce3d6`,
`948227f16aa92e5eb1d6eccecf5946e4b626243796bd7b542bf4f36e804948da`다.

```sh
npm run typecheck
npm run build
node --import tsx --test --test-concurrency=2 test/*.test.ts
npm exec --offline --package=node@22 -- node --import tsx --test --test-concurrency=2 test/*.test.ts
npm run test:package-bin
npm exec --offline --package=node@22 -- node --import tsx --test test/cli-package-bin.integration.ts
(cd lean && lake build)
node --import tsx --test test/lean4.integration.ts
npm exec --offline --package=node@22 -- node --import tsx --test test/lean4.integration.ts
python3 -B scripts/benchmark-core-cli.py --samples 20
npm exec --offline --package=node@22 -- python3 -B scripts/benchmark-core-cli.py --samples 20
uv run --offline --no-project --with-requirements scripts/requirements-standards.txt python3 -B scripts/validate-rdf.py
python3 -B scripts/test_functional_assurance.py
uv run --offline --no-project --with-requirements scripts/requirements-standards.txt python3 -B scripts/functional_assurance.py validate
python3 -B scripts/test_lineage_coverage.py
python3 -B scripts/check-docs.py
```

RDF 도구는 Python 3.12.13 / RDFLib 7.6.0 / pySHACL 0.40.1이었다. 전체 명령은 위 artifact
summary에 있다. 공유 호스트에서는 기존 managed runner의 admission과 예산을 사용한다.
다음 구현은 **CP03의 dirty bundle+sidecar 통합 export → P04 복원·프로필 전환 연결**이다.
P07/P11/P12 및 다른 profile 인수는 미완료다. 이번 범위에서 HSWM 학습 효능·원격 KG 갱신·배포는 수행하지 않았다.

## 2026-11-06 B0 → C04 → C02/C03 → 통합 검증

최종 구현·전체 CLI 회귀 판본은 `1523f27822864e8267ef3cb049f346b644648531`다. 최초 CLI 구현은 `4d80a74`다. 구현·테스트·package 파일
210개의 bytes를 그 Git revision과 대조했다. 이후 문서·작업 상태·실행 영수증은 별도
기록 변경이다. 전체 제품의 기능 완전성·모든 OS·성능 qualification을 선언하지 않는다. 특히 마지막 Lean 반복 실패는 미해결이다. 다음 결정은 같은 소스의 Lean 프로세스 대기·자원·환경을 격리 진단하는 것이며, timeout을 늘려 PASS로 바꾸지 않는다.

| 단계 | 결과 |
|---|---|
| B0 | 기존 Node 24.20.0 테스트 **649 PASS**, 실패·skip 0, 타입·빌드 PASS. |
| C04 | tarball을 격리 consumer에 lockfile 판본으로 설치해 실제 bin·모든 SDK export·MCP 초기화/check를 검증했다. 검사 대상은 원래 source tree/tsx를 사용하지 않는다. `npm run test:package-bin`과 CI Node 22/24 matrix에 연결했다. |
| C02 | adapt의 hop/resource/link/visit/via·compact bytes/cache/stats 옵션을 구현했다. 콜론이 있는 native link ID, property/resource/federation, source context 대조와 입력 전 거부를 검사했다. |
| C03 | pure check/compile/context의 stdin을 구현했다. 파일/stdin 원문을 1 MiB·유효한 UTF-8로 제한하고 stdin deadline 기본 15초·설정 1..60000ms, 입력 종료/오류/초과 시 정리를 검사했다. |
| 집중 회귀 | 현재 판본에서 관련 CLI·adapter 검사 **27 PASS**, 실패·skip 0. |
| B4 Node 24 | 전체 **657 PASS**, 실패·skip 0, 타입·빌드·실제 설치 패키지 gate PASS. |
| B4 Node 22 | Node 22.23.4 전체 **657 PASS**, 실패·skip 0, 실제 설치 패키지 gate PASS. |
| Lean / 전체 B4 | 빌드 PASS. `--threads=1`에서 한 차례 **4 PASS**했으나, 최종 후보의 memory/disk scratch 재실행은 모두 **4 timeout**이다. 기존 30초 제한은 유지했다. 반복성이 해결되지 않아 **B4 전체 완료는 미확정**이다. |
| 구조·기존 계약 | engineering 반례 25 PASS, portable-transfer 계약 12 PASS, 선언 RDF/SHACL 및 타입 IRI 충돌 검사 PASS, engineering RDF/SHACL PASS, PT01 질의 8·부정 사례 11 PASS, 기능 계획 24 tests·9 queries·11 RDF 부정 사례 PASS, 현재 architecture 부정 사례 18 PASS. |

실행 환경 문제도 보존한다. 첫 B0 실행은 NFS의 remapped ownership 때문에 Git fixture가
거부되어 중단했다. 관리형 64 MiB 메모리 scratch에서 같은 기준을 다시 실행해 통과했다.
C04 첫 시도는 offline registry metadata 부재, 두 번째는 NFS에서 pack 종료 제한에 걸렸다.
lockfile 기반 `npm ci`, update notifier 비활성화, 관리형 memory scratch를 사용한 실행에서
통과했다. 검사를 약화하거나 전역 Git safe.directory 예외를 만들지 않았다.

관리형 실행 ID: 초기 B0 `4014d5f0f9de4c58a2a7298f189a8081`(중단), B0 PASS
`3c235788161147ea9ebae7f57e6570cf`, 초기 package `c356b0e5f47e401e8d251678c2a57a00`와
`4988e63f3ba547c0b2ae179da4964c7b`(실패), package PASS `a90b18eafd974a2eaa5ec875f2b51aab`,
초기 통합 실행 `061373b056c4463bb63a5426e04df366`, Lean 재검증 `d6a7365d76f2413a9a8f3194378dd97f`, 단일 worker probe `14a23a7992e14d76ab3c864ef609bd3b`, bounded Lean PASS `00d6a4e305be4f989532b822d00c0565`. 최종 후보 실행 `7386cd2db2a747feafa34a77ff83cf69`와 disk Lean 재검증 `04d7d48b644449b2ac31fc1ba6f1e6b5`의 실패도 보존한다. 대기 취소 `32ceb7769f7241dd9b1fbe9244cbda65` 후 슬롯 반환을 확인하고 최종 후보를 재실행했다. 원시 로그는 관리형 artifact store에 둔다.
CI가 소비하는 기존 [코어 CLI 영수증 형식](../research/architecture/core-cli-c02-c04.receipt.json)과
[현재 작업 그래프](../research/architecture/syntax-cli.graph.json)에 완료 근거를 연결했다.

```sh
npm run typecheck
node --import tsx --test --test-concurrency=2 test/*.test.ts
npm run build
npm run test:package-bin
npm run test:lean
```

공유 호스트에서는 위 무거운 검사를 기존 managed runner의 admission·RAM·scratch 한도 안에서
실행한다. 이번 Linux 검증을 macOS/Windows나 원격 서비스 실행으로 집계하지 않는다.
코어 CLI 작업의 완료와 [기능 완전성 계약](../docs/FUNCTIONAL_COMPLETENESS.md)의 각 profile
전체 인수는 구분한다. 성능 workload의 p95·운영 효능·모든 조합의 인수는 미측정이다.

## 2026-11-03 기능 완전성·Git 커밋 연결 후속 검증

**판정: 현재 USL은 기능적으로 완벽하거나 개발 계획 전체가 완료된 상태가 아니다.**
수정 전 기준 `3b872fc`, Linux / Node 24.20.0 / Git 2.47.3 / Effect 3.22.1에서 검사했다.
유한한 로컬 검사는 모든 환경·입력에서의 무결함을 증명하지 않는다. 아래는 SECONDARY_AI 평가다.

### 새로 재현하고 수정한 커밋 연결 결함

| 우선순위 | 반례 | 수정 범위 |
|---|---|---|
| P1 | Git replace ref가 commit 또는 blob을 대체하면 같은 pinned locator에서 다른 내용이 반환된다. | [resolver](../src/resolve.ts)와 이력 수집·검증의 Git 조회에 `--no-replace-objects`를 적용한다. |
| P1 | 상속된 `GIT_DIR`/`GIT_WORK_TREE`가 등록된 저장소 대신 다른 저장소를 읽게 한다. | resolver Git subprocess의 환경을 제한해 등록된 checkout을 사용한다. |
| P1 | 축약 해시와 같은 이름의 branch가 원래 object 대신 선택된다. 존재하지 않는 전체 해시도 같은 이름의 ref로 위장할 수 있다. | ref 이름 해석 대신 object prefix를 직접 열거하고 유일한 commit object인지 확인한다. 실제 객체가 없으면 ORPHAN, 여러 개면 AMBIGUOUS다. blob/tag ID를 commit ID로 승격하지 않는다. |

[Git 회귀 테스트](../test/resolve.test.ts)의 신규 4개 검사가 수정 전 실패하고 수정 후 통과했다.
공통 Git 작업 전체나 외부 서비스의 무결성을 증명한 것은 아니다. 변경 범위는 core resolver와 명시된 이력 수집 경로다.

### 실제 지원과 남은 기능

| 대상 | 이번 확인 |
|---|---|
| 커밋·해당 판본의 파일·줄 범위 | 지원. 실제 빌드 CLI에서 아래 두 자원은 RESOLVES이며 파일 hash를 원래 Git blob과 대조했다. 저장소 ID에 대한 로컬 checkout 등록과 읽기 scope가 필요하다. |
| 커밋 시각·부모·출처 | 기존 `committedAt`에 `authoredAt`을 추가해 시각과 시간대를 구분한다. 다른 작성/커밋 시각 및 replacement ref를 가진 합성 Git 저장소로 검증했다. [개발 이력](../docs/DEVELOPMENT_LINEAGE.md)의 Commit metadata 및 inventory에 보존한다. |
| Git 함수/심볼 선택 | 문법은 보존하지만 `::observeProgram` 실제 조회는 AMBIGUOUS: 별도 symbol adapter가 필요하다. 파일/줄 조회 성공을 심볼 확인으로 집계하지 않는다. |
| adapt 탐색 옵션 | `adapt --operation context --max-hops 1`은 exit 64 / unknown option. C02가 남아 있다. |
| 순수 CLI stdin | 유효한 선언을 stdin으로 보내도 `check --source -`는 exit 1 / ENOENT로 실패한다. C03가 남아 있다. |
| 배포된 package bin 검사 | `node dist/src/cli.js check`는 PASS. 설치된 bin symlink의 지속적인 CI gate(C04)까지 구현됐다는 뜻은 아니다. |
| native 후속 구현 | P04/P07/P11/P12는 기존 계획에서 PLANNED다. 이번 Git 수정을 그 기능들의 완료로 집계하지 않는다. |
| 의미·권한·표준 범위 | 의미 진실성은 NOT_EVALUATED이고 링크는 권한을 주지 않는다. 범용 RDF/OWL 추론·SPARQL 엔진 등은 [명시된 지원 범위](../docs/STANDARDS_COVERAGE.md) 밖이다. 의도적인 범위 경계와 개발 결함을 구별한다. |

```usl
usl "0.1";
namespace "git.commit.audit";
resource revision = "git://github.com/gj3447/USL@989276e9a7570e19d8fd286877be11e6ffb3cbcf";
resource implementation = "git://github.com/gj3447/USL@989276e9a7570e19d8fd286877be11e6ffb3cbcf:src/language/runtime.ts";
meaning snapshot(file: git_repo, revision: git_repo) = "File bytes at this exact Git commit";
link version = snapshot(file: implementation, revision: revision);
```

직전 작업의 `989276e`는 **2026-11-03 05:30:20 UTC**, `3b872fc`는 **05:31:22 UTC**가 커미터 시각이다.
두 시각은 Git 객체의 기록이다. 실제 작업 시각·서버 수신 시각·서명된 시각 증명은 아니다.
resolver의 `resolvedAt`은 조회 시각이므로 커밋 시각으로 사용하지 않는다. 일반 resolver 응답에 커밋 metadata가 자동 포함되는 것은 아니다.

### 검증과 다음 결정

관련 TypeScript **66 PASS**, Python 이력 회귀 **14 PASS**, 기존 공학 반례 **25 PASS**.
타입·빌드 및 실제 빌드 CLI의 커밋/파일 관측을 통과했다.
전체 TypeScript 회귀 실행은 공유 runner의 선행 대기와 memory-reserve 조건 때문에 시작되지 않았다.
따라서 이전 전체 회귀나 Lean 결과를 이번 PASS로 옮기지 않는다.

```sh
node --import tsx --test --test-concurrency=1 \
  test/resolve.test.ts test/locator.test.ts test/permissions.test.ts \
  test/observation.test.ts test/observation-validation.test.ts test/adapters.test.ts \
  test/binding-inspection.test.ts test/native-observation.test.ts
python3 -B scripts/test_lineage_coverage.py
npm run typecheck
npm run build
npm run engineering:check
python3 -B scripts/build-development-lineage.py --check-current
uv run --offline --no-project --with-requirements scripts/requirements-standards.txt \
  python3 -B scripts/validate-development-lineage.py
```

다음 구현 우선순위는 실제 CLI 공백 C02/C03, 배포 bin gate C04, 필요한 심볼 adapter와 native 잔여 작업의 범위 확정이다.
커밋 연결을 쓸 때는 전체 object ID를 기본으로 하고 커밋 날짜·관측 날짜·의미 검증 결과를 분리한다.

## 2026-11-03 SDK 입력·읽기 수명 적대적 검증

**재현한 결함 3종을 수정했다. USL 전체 기능의 완성·전체 회귀 통과 판정은 아니다.**
수정 전 기준은 `264f034`, 환경은 Linux / Node 24.20.0 / Effect 3.22.1이다.
이 절은 다음 구현 담당자를 위한 SECONDARY_AI 검토 기록이다.

| 우선순위·위치 | 수정 전 재현 | 수정 및 회귀 근거 |
|---|---|---|
| P1 · [관측 SDK](../src/language/runtime.ts) | 직접 전달한 `SemanticPlan`에서 참여 자원 선언을 지워도 전체 `status: RESOLVES`가 반환된다. 의미 선언을 지우면 resolver 실행 후 TypeError가 발생한다. | 기존 compiler/host 검증을 관측 전에도 적용한다. 누락·중복·역할/타입 불일치·잘못된 locator·schema/version/status 등 12개 변이를 `ObservationError`로 거부하며 resolver 호출은 0이다. [테스트](../test/observation-boundaries.test.ts)는 원래 필드 순서와 plan digest 보존도 확인한다. 기존 CLI/adapter의 검증을 우회했다는 주장은 아니다. |
| P2 · [native HTTP](../src/addons/native-http.ts) | 큰 Content-Length 또는 Cache-Control을 보고 HOLD를 반환하지만, 본문을 끝내지 않는 서버와의 연결이 timeout 이후에도 남는다. 헤더 단계에서 reader를 얻기 전에 빠져나오고 timer만 해제한다. | 모든 반환 경로의 finally에서 요청을 abort한다. [로컬 실제 HTTP 테스트](../test/native-http.test.ts)는 두 거부 조건에서 상대 응답의 close 이벤트까지 확인한다. 정상 GET·redirect·304/cache 재검사도 통과한다. |
| P2 · [제한 파일 읽기](../src/bounded-read.ts) | writer 없는 FIFO는 `open("r")`에서 멈춰 regular-file 검사와 AbortSignal 확인까지 도달하지 못한다. | nonblocking open 후 같은 handle의 fstat으로 거부한다. [FIFO 테스트](../test/bounded-read.test.ts)는 수정 전 실패하고 수정 후 통과한다. 크기 한도·파일 성장·UTF-8·handle 정리 검사도 유지한다. Linux 재현이며 Windows FIFO 검사는 skip한다. 일반 파일/NFS의 모든 OS 지연을 취소할 수 있다는 보장은 아니다. |

부정 검사를 먼저 실행해 실패를 확인하고, 제품 코드 수정 후 같은 검사와 관련 회귀를 실행했다.

- 집중 회귀 **83 PASS**, 실패·skip 0. 관측·adapter·code·native HTTP·파일 읽기 경계를 포함한다.
- native 구현 묶음 **82 PASS**, 실패·skip 0. 위 83개와 일부 겹치므로 합산하지 않는다. [기존 checks.json](../research/native-development/implementation/checks.json)의 정확한 명령·pin과 기존 TAP 출력으로 재현한다.
- `npm run engineering:build`: 기존 반례 **25 PASS**. 소스 변경으로 실패한 `engineering:check`는 실제 재실행 후 기존 receipt/graph/lock을 갱신하여 PASS로 복구했다.
- `npm run typecheck`, `npm run build`, 문서 링크·archive hash 검사, `git diff --check` PASS.
- 전체 `test/*.test.ts` 묶음은 **NOT_RUN**. 관리형 실행이 `memory-reserve`와 선행 대기로 시작되지 않았고, 세 차례 진전 없는 admission 관측 후 취소했다. 작은 집중 검사를 전체 회귀로 대체 집계하지 않는다. Lean·전체 CI·독립 RDF/SHACL·외부 서비스 실행도 이번 검증 범위에 없다.

```sh
node --import tsx --test --test-concurrency=1 \
  test/observation*.test.ts test/adapters.test.ts test/adapter-boundaries.test.ts \
  test/native-observation.test.ts test/native-http.test.ts test/bounded-read.test.ts test/code.test.ts
npm run typecheck
npm run build
npm run engineering:check
python3 -B scripts/build-native-implementation.py --check
python3 -B scripts/check-docs.py
```

기존 CI와 native 구현 생성기가 소비하는 기록만 갱신했다. 새 영수증 종류나 전체 소스 사본은 추가하지 않았다.
다음 결정은 자원 admission이 가능할 때 전체 회귀/CI를 실행하는 것이다. 이번 수정으로 미완료 native P04/P07/P11/P12, agent transport 연동이나 학습 효능을 완료로 바꾸지 않는다.

## 과거 기록

- [2026-09-28 Lean 증명 범위 감사](LEAN_SCOPE_2026-09-28.md) · [같은 구현의 TS 282개 재실행 로그](current-state-2026-09-28-tests.log) · [현재 상태 그래프와 후속 계획](../docs/CURRENT_STATE_AND_NEXT_STEPS.md)
- [2026-09-28 현재 상태 그래프의 독립 RDF/SHACL 검사](current-state-2026-09-28-standards.json)

- [2026-09-22 기능 카탈로그: SDK·CLI·MCP 통합 검증](CAPABILITY_CATALOG_2026-09-22.md)

- [2026-09-22 공학 보완 계약·40항목 그래프 검증](ENGINEERING_CONTRACTS_2026-09-22.md) · [독립 RDF/SHACL 결과](engineering-standards-2026-09-22.json)

이 디렉터리의 날짜별 보고서·로그·source pin은 **해당 실행 시점의 증거**다. 특히 2026-09-08의 HSWM source pin은 그 시점의 USL 파일을 가리키므로 이후 구현 변경에 대한 최신 pin으로 재사용하지 않는다.

현재 실행 명령과 범위는 [README](../README.md)와 [Lean 검증 안내](../docs/LEAN4_INTEGRATION.md)를 따른다. 역사적 영수증과 관측은 고쳐 쓰지 않는다. 문서 정리 이전 원문은 [아카이브](../archive/README.md)에 보존했다.
