----------------------------- MODULE CommitGate -----------------------------
\* File contents are version counters. work, index, head, reviewed, and
\* reviewHead map each file to a version, so a second edit, git add -A, and
\* land after a commit stay faithful to loop.mjs. Invariants read lastDecision
\* from the command actions, plus skip history.
EXTENDS Naturals

CONSTANTS MaxVer

VARIABLES gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
          gateBumpedAfterSkip, reviewed, work, index, head, reviewedTree, reviewHead,
          prevHead, lastDecision, lastUsedSkip, lastGateOn, lastTakesWorking, lastCmd,
          declinedWithSkip, checked, cmd

vars == <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
          gateBumpedAfterSkip, reviewed, work, index, head, reviewedTree, reviewHead,
          prevHead, lastDecision, lastUsedSkip, lastGateOn, lastTakesWorking, lastCmd,
          declinedWithSkip, checked, cmd>>

Files == {"a", "b"}
Versions == 0..MaxVer
Zero == [f \in Files |-> 0]

Same(left, right) == left = right

HeadMoved == reviewed /\ ~Same(head, reviewHead)

Unreviewed ==
  reviewed /\ \E f \in Files : work[f] # reviewedTree[f] /\ reviewedTree[f] = reviewHead[f]

ReviewedEdit ==
  reviewed /\ ~Same(work, reviewedTree) /\ ~Unreviewed

CommitLandedSince == landedSinceSkip

PendingSkip == skipFile /\ skipFresh /\ ~CommitLandedSince

StagedTree(stagedInCommand) ==
  IF stagedInCommand = "all" THEN work ELSE index

ReviewVerdict(skipOnce, stagedInCommand) ==
  IF skipOnce THEN "ask"
  ELSE IF ~reviewed THEN "deny"
  ELSE IF HeadMoved THEN "deny"
  ELSE IF Unreviewed THEN "deny"
  ELSE IF ReviewedEdit THEN "ask"
  ELSE
    LET staged == StagedTree(stagedInCommand)
    IN IF Same(staged, reviewedTree) THEN "ask"
       ELSE IF stagedInCommand = "some" THEN "ask"
       ELSE IF Same(staged, head) THEN "ask"
       ELSE "deny"

CommitVerdict(skipOnce, stagedInCommand, noVerify) ==
  LET decision == ReviewVerdict(skipOnce, stagedInCommand)
  IN IF noVerify /\ decision # "deny" THEN "ask" ELSE decision

GateDecision(skipOnce, stagedInCommand, noVerify) ==
  IF ~gateOn THEN "ignored"
  ELSE CommitVerdict(skipOnce, stagedInCommand, noVerify)

Init ==
  /\ gateOn = FALSE
  /\ skipFile = FALSE
  /\ skipFresh = FALSE
  /\ landedSinceSkip = FALSE
  /\ skipRequested = FALSE
  /\ skipConsumed = FALSE
  /\ gateBumpedAfterSkip = FALSE
  /\ reviewed = FALSE
  /\ work = Zero
  /\ index = Zero
  /\ head = Zero
  /\ reviewedTree = Zero
  /\ reviewHead = Zero
  /\ prevHead = Zero
  /\ lastDecision = "none"
  /\ lastUsedSkip = FALSE
  /\ lastGateOn = FALSE
  /\ lastTakesWorking = FALSE
  /\ lastCmd = "init"
  /\ declinedWithSkip = FALSE
  /\ checked = FALSE
  /\ cmd = [name |-> "init"]

IdleCheck ==
  /\ checked' = FALSE
  /\ lastDecision' = "none"
  /\ lastUsedSkip' = FALSE
  /\ lastGateOn' = FALSE
  /\ lastTakesWorking' = FALSE
  /\ lastCmd' = "idle"

GateOn ==
  /\ gateOn' = TRUE
  /\ skipFresh' = FALSE
  /\ gateBumpedAfterSkip' = (gateBumpedAfterSkip \/ skipFile)
  /\ declinedWithSkip' = FALSE
  /\ IdleCheck
  /\ cmd' = [name |-> "gateOn"]
  /\ UNCHANGED <<skipFile, landedSinceSkip, skipRequested, skipConsumed, reviewed,
                 work, index, head, reviewedTree, reviewHead, prevHead>>

GateOff ==
  /\ gateOn
  /\ gateOn' = FALSE
  /\ skipFile' = FALSE
  /\ skipFresh' = FALSE
  /\ gateBumpedAfterSkip' = (gateBumpedAfterSkip \/ skipFile)
  /\ declinedWithSkip' = FALSE
  /\ checked' = FALSE
  /\ lastDecision' = "none"
  /\ lastUsedSkip' = FALSE
  /\ lastGateOn' = FALSE
  /\ lastTakesWorking' = FALSE
  /\ lastCmd' = "gateOff"
  /\ cmd' = [name |-> "gateOff"]
  /\ UNCHANGED <<landedSinceSkip, skipRequested, skipConsumed, reviewed, work, index, head,
                 reviewedTree, reviewHead, prevHead>>

SkipOnce ==
  /\ gateOn
  /\ skipFile' = TRUE
  /\ skipFresh' = TRUE
  /\ landedSinceSkip' = FALSE
  /\ skipRequested' = TRUE
  /\ skipConsumed' = FALSE
  /\ gateBumpedAfterSkip' = FALSE
  /\ declinedWithSkip' = FALSE
  /\ IdleCheck
  /\ cmd' = [name |-> "skipOnce"]
  /\ UNCHANGED <<gateOn, reviewed, work, index, head, reviewedTree, reviewHead, prevHead>>

Review ==
  /\ ~Same(work, head)
  /\ reviewed' = TRUE
  /\ reviewedTree' = work
  /\ reviewHead' = head
  /\ IdleCheck
  /\ cmd' = [name |-> "review"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
                 gateBumpedAfterSkip, work, index, head, prevHead, declinedWithSkip>>

Edit(file) ==
  /\ work[file] < MaxVer
  /\ work' = [work EXCEPT ![file] = work[file] + 1]
  /\ IdleCheck
  /\ cmd' = [name |-> IF file = "a" THEN "editA" ELSE "editB"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
                 gateBumpedAfterSkip, reviewed, index, head, reviewedTree, reviewHead, prevHead,
                 declinedWithSkip>>

EditA == Edit("a")
EditB == Edit("b")

StageAll ==
  /\ index' = work
  /\ IdleCheck
  /\ cmd' = [name |-> "stageAll"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
                 gateBumpedAfterSkip, reviewed, work, head, reviewedTree, reviewHead, prevHead,
                 declinedWithSkip>>

StagePartial ==
  /\ index' = [index EXCEPT !["a"] = work["a"]]
  /\ IdleCheck
  /\ cmd' = [name |-> "stagePartial"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
                 gateBumpedAfterSkip, reviewed, work, head, reviewedTree, reviewHead, prevHead,
                 declinedWithSkip>>

StageBase ==
  /\ index' = head
  /\ IdleCheck
  /\ cmd' = [name |-> "stageBase"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
                 gateBumpedAfterSkip, reviewed, work, head, reviewedTree, reviewHead, prevHead,
                 declinedWithSkip>>

Check(name, stagedInCommand, takesWorking, noVerify, stagedIndex) ==
  LET commandStaging == IF takesWorking THEN "all" ELSE stagedInCommand
      skipOnce == gateOn /\ PendingSkip
      decision == GateDecision(skipOnce, commandStaging, noVerify)
  IN /\ lastDecision' = decision
     /\ lastUsedSkip' = skipOnce
     /\ lastGateOn' = gateOn
     /\ lastTakesWorking' = takesWorking
     /\ lastCmd' = name
     /\ checked' = TRUE
     /\ skipFile' = (skipFile /\ PendingSkip)
     /\ skipFresh' = (skipFresh /\ PendingSkip)
     /\ declinedWithSkip' = FALSE
     /\ index' = stagedIndex
     /\ cmd' = [name |-> name]
     /\ UNCHANGED <<gateOn, landedSinceSkip, skipRequested, skipConsumed, gateBumpedAfterSkip,
                    reviewed, work, head, reviewedTree, reviewHead, prevHead>>

CheckPlain == Check("checkPlain", "none", FALSE, FALSE, index)
CheckAll == Check("checkAll", "all", TRUE, FALSE, index)
PartialAddCommit == Check("partialAddCommit", "some", FALSE, FALSE, index)
AddAllCommit == Check("addAllCommit", "all", TRUE, FALSE, index)
NoVerifyCommit == Check("noVerifyCommit", "none", FALSE, TRUE, index)
NoVerifyAll == Check("noVerifyAll", "all", TRUE, TRUE, index)

TwoCommits ==
  LET firstSkip == gateOn /\ PendingSkip
      first == GateDecision(firstSkip, "all", FALSE)
      second == GateDecision(FALSE, "all", FALSE)
      strictest == IF "deny" \in {first, second} THEN "deny"
                   ELSE IF "ignored" \in {first, second} THEN "ignored"
                   ELSE IF "ask" \in {first, second} THEN "ask"
                   ELSE "allow"
  IN /\ lastDecision' = strictest
     /\ lastUsedSkip' = firstSkip
     /\ lastGateOn' = gateOn
     /\ lastTakesWorking' = TRUE
     /\ lastCmd' = "twoCommits"
     /\ checked' = TRUE
     /\ skipFile' = (skipFile /\ PendingSkip)
     /\ skipFresh' = (skipFresh /\ PendingSkip)
     /\ declinedWithSkip' = FALSE
     /\ cmd' = [name |-> "twoCommits"]
     /\ UNCHANGED <<gateOn, landedSinceSkip, skipRequested, skipConsumed, gateBumpedAfterSkip,
                    reviewed, work, index, head, reviewedTree, reviewHead, prevHead>>

Decline ==
  /\ checked
  /\ lastDecision \in {"ask", "allow", "ignored"}
  /\ declinedWithSkip' = lastUsedSkip
  /\ checked' = FALSE
  /\ cmd' = [name |-> "decline"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
                 gateBumpedAfterSkip, reviewed, work, index, head, reviewedTree, reviewHead, prevHead,
                 lastDecision, lastUsedSkip, lastGateOn, lastTakesWorking, lastCmd>>

Land ==
  /\ checked
  /\ lastDecision \in {"ask", "allow", "ignored"}
  /\ LET committed == IF lastCmd = "partialAddCommit" THEN [index EXCEPT !["a"] = work["a"]]
                      ELSE IF lastTakesWorking THEN work
                      ELSE index
     IN /\ ~Same(committed, head)
        /\ prevHead' = head
        /\ head' = committed
        /\ index' = committed
  /\ landedSinceSkip' = (landedSinceSkip \/ skipRequested)
  /\ skipConsumed' = (skipConsumed \/ skipRequested)
  /\ checked' = FALSE
  /\ declinedWithSkip' = FALSE
  /\ cmd' = [name |-> "land"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, skipRequested, gateBumpedAfterSkip, reviewed,
                 work, reviewedTree, reviewHead, lastDecision, lastUsedSkip, lastGateOn,
                 lastTakesWorking, lastCmd>>

Reset ==
  /\ landedSinceSkip
  /\ ~Same(head, prevHead)
  /\ head' = prevHead
  /\ IdleCheck
  /\ cmd' = [name |-> "reset"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
                 gateBumpedAfterSkip, reviewed, work, index, reviewedTree, reviewHead, prevHead,
                 declinedWithSkip>>

Next ==
  \/ GateOn \/ GateOff \/ SkipOnce \/ Review
  \/ EditA \/ EditB
  \/ StageAll \/ StagePartial \/ StageBase
  \/ CheckPlain \/ CheckAll \/ PartialAddCommit \/ AddAllCommit \/ NoVerifyCommit \/ NoVerifyAll
  \/ TwoCommits \/ Decline \/ Land \/ Reset

View == <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
          gateBumpedAfterSkip, reviewed, work, index, head, reviewedTree, reviewHead,
          prevHead, lastDecision, lastUsedSkip, lastGateOn, lastTakesWorking, lastCmd,
          declinedWithSkip, checked>>

CheckCmds == {"checkPlain", "checkAll", "partialAddCommit", "addAllCommit",
              "noVerifyCommit", "noVerifyAll", "twoCommits"}

SkipOnceConsumedOnceACommitLands == skipConsumed => ~PendingSkip

DeclinedSkipStillPending == declinedWithSkip => PendingSkip

HeadMoveDeniesReuse ==
  /\ checked
  /\ lastGateOn
  /\ ~lastUsedSkip
  /\ lastCmd \in CheckCmds
  /\ HeadMoved
  => lastDecision = "deny"

UnreviewedFileDenies ==
  /\ checked
  /\ lastGateOn
  /\ ~lastUsedSkip
  /\ lastCmd \in CheckCmds
  /\ ~HeadMoved
  /\ Unreviewed
  => lastDecision = "deny"

ReviewedEditAsks ==
  /\ checked
  /\ lastGateOn
  /\ ~lastUsedSkip
  /\ lastCmd \in {"checkPlain", "checkAll", "addAllCommit"}
  /\ ~HeadMoved
  /\ ReviewedEdit
  => lastDecision = "ask"

PartialStageAsks ==
  /\ checked
  /\ lastGateOn
  /\ ~lastUsedSkip
  /\ lastCmd = "partialAddCommit"
  /\ reviewed
  /\ ~HeadMoved
  /\ Same(work, reviewedTree)
  => lastDecision = "ask"

StagedMismatchDenies ==
  /\ checked
  /\ lastGateOn
  /\ ~lastUsedSkip
  /\ lastCmd \in {"checkPlain", "noVerifyCommit"}
  /\ reviewed
  /\ ~HeadMoved
  /\ Same(work, reviewedTree)
  /\ ~Same(index, reviewedTree)
  /\ ~Same(index, head)
  => lastDecision = "deny"

EmptyIndexPlainCommitAsks ==
  /\ checked
  /\ lastGateOn
  /\ ~lastUsedSkip
  /\ lastCmd = "checkPlain"
  /\ reviewed
  /\ ~HeadMoved
  /\ Same(work, reviewedTree)
  /\ Same(index, head)
  /\ ~Same(index, reviewedTree)
  => lastDecision = "ask"

PlainCommitUsesIndex ==
  /\ checked
  /\ lastGateOn
  /\ ~lastUsedSkip
  /\ lastCmd = "checkPlain"
  /\ reviewed
  /\ ~HeadMoved
  /\ Same(work, reviewedTree)
  /\ ~Same(index, work)
  /\ ~Same(index, head)
  => lastDecision = "deny"

CommitAllUsesWork ==
  /\ checked
  /\ lastGateOn
  /\ ~lastUsedSkip
  /\ lastCmd = "checkAll"
  /\ reviewed
  /\ ~HeadMoved
  /\ Same(work, reviewedTree)
  => lastDecision = "ask"

AddAllCommitUsesWork ==
  /\ checked
  /\ lastGateOn
  /\ ~lastUsedSkip
  /\ lastCmd = "addAllCommit"
  /\ reviewed
  /\ ~HeadMoved
  /\ Same(work, reviewedTree)
  => lastDecision = "ask"

NoVerifyKeepsDeny ==
  /\ checked
  /\ lastGateOn
  /\ ~lastUsedSkip
  /\ lastCmd \in {"noVerifyCommit", "noVerifyAll"}
  /\ (~reviewed \/ HeadMoved \/ Unreviewed)
  => lastDecision = "deny"

SkipCoversOnlyFirstCommit ==
  /\ checked
  /\ lastCmd = "twoCommits"
  /\ lastUsedSkip
  /\ ~reviewed
  => lastDecision = "deny"

GateOffClearsSkip == ~gateOn => /\ ~skipFile /\ ~PendingSkip

SkipHonorsGateOff == gateBumpedAfterSkip => ~PendingSkip

GateOffIgnoresCommit ==
  /\ checked
  /\ ~lastGateOn
  /\ lastCmd \in CheckCmds
  => lastDecision = "ignored"
=============================================================================
