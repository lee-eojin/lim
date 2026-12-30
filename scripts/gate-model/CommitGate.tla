----------------------------- MODULE CommitGate -----------------------------
\* The commit gate in plugins/review-loop/skills/review-loop/scripts/loop.mjs.
\* work, index, and reviewedTree are the files that differ from HEAD, so a later
\* review can leave the index short of the new snapshot. skipConsumed and
\* gateBumpedAfterSkip are history: they stay true after reset or gate --off.
EXTENDS FiniteSets

VARIABLES gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
          gateBumpedAfterSkip, headMoved, reviewed, work, index, reviewedTree,
          lastDecision, lastUsedSkip, lastGateOn, lastTakesWorking, lastCmd,
          declinedWithSkip, checked, cmd

vars == <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
          gateBumpedAfterSkip, headMoved, reviewed, work, index, reviewedTree,
          lastDecision, lastUsedSkip, lastGateOn, lastTakesWorking, lastCmd,
          declinedWithSkip, checked, cmd>>

Files == {"a", "b"}

\* commitLandedSince in loop.mjs: a commit reached HEAD after the skip was asked.
CommitLandedSince == landedSinceSkip

\* pendingSkip in loop.mjs: skip-once.json is pending only while requestedAt is
\* at least gate.json updatedAt and no commit has landed.
PendingSkip == skipFile /\ skipFresh /\ ~CommitLandedSince

\* reviewVerdict in loop.mjs for a finished review with proof and no pending
\* decisions. A pending skip asks first. HEAD past the review base denies reuse.
\* A file outside reviewedTree denies. A later edit of a reviewed file asks.
\* Staging all counts as the reviewed tree. A partial git add asks when the
\* staged tree differs. A staged tree that is neither the review nor HEAD denies.
ReviewVerdict(skipOnce, stagedInCommand) ==
  IF skipOnce THEN "ask"
  ELSE IF ~reviewed THEN "deny"
  ELSE IF headMoved THEN "deny"
  ELSE IF work # reviewedTree THEN
         IF ~(work \subseteq reviewedTree) THEN "deny" ELSE "ask"
  ELSE
    LET stagedTree == IF stagedInCommand = "all" THEN reviewedTree ELSE index
    IN IF stagedTree = reviewedTree THEN "ask"
       ELSE IF stagedInCommand = "some" THEN "ask"
       ELSE IF stagedTree = {} THEN "ask"
       ELSE "deny"

\* commitVerdict in loop.mjs: --no-verify turns allow or ask into ask, and leaves deny.
CommitVerdict(skipOnce, stagedInCommand, noVerify) ==
  LET decision == ReviewVerdict(skipOnce, stagedInCommand)
  IN IF noVerify /\ decision # "deny" THEN "ask" ELSE decision

\* gateVerdicts in loop.mjs: a disabled gate writes no verdict. readGate supplies
\* enabled and skipOnce. commitsIndex chooses the index or the working tree.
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
  /\ headMoved = FALSE
  /\ reviewed = FALSE
  /\ work = {"a"}
  /\ index = {}
  /\ reviewedTree = {}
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

\* gate --on in loop.mjs: updatedAt moves forward, so an older skip is stale.
GateOn ==
  /\ ~gateOn
  /\ gateOn' = TRUE
  /\ skipFresh' = FALSE
  /\ gateBumpedAfterSkip' = (gateBumpedAfterSkip \/ skipFile)
  /\ IdleCheck
  /\ cmd' = [name |-> "gateOn"]
  /\ UNCHANGED <<skipFile, landedSinceSkip, skipRequested, skipConsumed, headMoved,
                 reviewed, work, index, reviewedTree, declinedWithSkip>>

\* gate --off in loop.mjs: skip-once.json is removed and updatedAt moves forward.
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
  /\ UNCHANGED <<landedSinceSkip, skipRequested, skipConsumed, headMoved, reviewed,
                 work, index, reviewedTree>>

\* gate --skip-once in loop.mjs.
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
  /\ UNCHANGED <<gateOn, headMoved, reviewed, work, index, reviewedTree>>

\* A finished review snapshots the working tree. The index is left as it is.
Review ==
  /\ reviewed' = TRUE
  /\ reviewedTree' = work
  /\ headMoved' = FALSE
  /\ IdleCheck
  /\ cmd' = [name |-> "review"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
                 gateBumpedAfterSkip, work, index, declinedWithSkip>>

EditA ==
  /\ work' = (work \cup {"a"})
  /\ IdleCheck
  /\ cmd' = [name |-> "editA"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
                 gateBumpedAfterSkip, headMoved, reviewed, index, reviewedTree, declinedWithSkip>>

EditB ==
  /\ work' = (work \cup {"b"})
  /\ IdleCheck
  /\ cmd' = [name |-> "editB"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
                 gateBumpedAfterSkip, headMoved, reviewed, index, reviewedTree, declinedWithSkip>>

StageAll ==
  /\ index' = work
  /\ IdleCheck
  /\ cmd' = [name |-> "stageAll"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
                 gateBumpedAfterSkip, headMoved, reviewed, work, reviewedTree, declinedWithSkip>>

StagePartial ==
  /\ index' = (work \cap {"a"})
  /\ IdleCheck
  /\ cmd' = [name |-> "stagePartial"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
                 gateBumpedAfterSkip, headMoved, reviewed, work, reviewedTree, declinedWithSkip>>

StageBase ==
  /\ index' = {}
  /\ IdleCheck
  /\ cmd' = [name |-> "stageBase"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
                 gateBumpedAfterSkip, headMoved, reviewed, work, reviewedTree, declinedWithSkip>>

\* Checkout moves HEAD and writes a reflog entry that is not a commit (B160).
CheckoutAway ==
  /\ ~headMoved
  /\ headMoved' = TRUE
  /\ IdleCheck
  /\ cmd' = [name |-> "checkoutAway"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
                 gateBumpedAfterSkip, reviewed, work, index, reviewedTree, declinedWithSkip>>

CheckoutBack ==
  /\ headMoved
  /\ ~landedSinceSkip
  /\ headMoved' = FALSE
  /\ IdleCheck
  /\ cmd' = [name |-> "checkoutBack"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
                 gateBumpedAfterSkip, reviewed, work, index, reviewedTree, declinedWithSkip>>

Check(name, stagedInCommand, takesWorking, noVerify) ==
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
     /\ cmd' = [name |-> name]
     /\ UNCHANGED <<gateOn, landedSinceSkip, skipRequested, skipConsumed, gateBumpedAfterSkip,
                    headMoved, reviewed, work, index, reviewedTree>>

CheckPlain == Check("checkPlain", "none", FALSE, FALSE)
CheckAll == Check("checkAll", "all", TRUE, FALSE)
PartialAddCommit == Check("partialAddCommit", "some", FALSE, FALSE)
AddAllCommit == Check("addAllCommit", "all", FALSE, FALSE)
NoVerifyCommit == Check("noVerifyCommit", "none", FALSE, TRUE)
NoVerifyAll == Check("noVerifyAll", "all", TRUE, TRUE)

\* Two commits in one command: skip covers only the first (B159).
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
                    headMoved, reviewed, work, index, reviewedTree>>

\* A declined prompt, or a chained command that fails before git commit, does
\* not land a commit, so the skip stays (B156, B158).
Decline ==
  /\ checked
  /\ lastDecision \in {"ask", "allow", "ignored"}
  /\ declinedWithSkip' = lastUsedSkip
  /\ checked' = FALSE
  /\ cmd' = [name |-> "decline"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
                 gateBumpedAfterSkip, headMoved, reviewed, work, index, reviewedTree,
                 lastDecision, lastUsedSkip, lastGateOn, lastTakesWorking, lastCmd>>

Land ==
  /\ checked
  /\ lastDecision \in {"ask", "allow", "ignored"}
  /\ LET committed == IF lastTakesWorking THEN work ELSE index
     IN /\ work' = work \ committed
        /\ index' = index \ committed
  /\ headMoved' = TRUE
  /\ landedSinceSkip' = (landedSinceSkip \/ skipRequested)
  /\ skipConsumed' = (skipConsumed \/ skipRequested)
  /\ checked' = FALSE
  /\ declinedWithSkip' = FALSE
  /\ cmd' = [name |-> "land"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, skipRequested, gateBumpedAfterSkip, reviewed,
                 reviewedTree, lastDecision, lastUsedSkip, lastGateOn, lastTakesWorking, lastCmd>>

\* git reset after a landed commit moves HEAD back. The skip stays used up (B157).
Reset ==
  /\ headMoved
  /\ landedSinceSkip
  /\ headMoved' = FALSE
  /\ work' = {"a"}
  /\ index' = {}
  /\ IdleCheck
  /\ cmd' = [name |-> "reset"]
  /\ UNCHANGED <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
                 gateBumpedAfterSkip, reviewed, reviewedTree, declinedWithSkip>>

Next ==
  \/ GateOn \/ GateOff \/ SkipOnce \/ Review
  \/ EditA \/ EditB
  \/ StageAll \/ StagePartial \/ StageBase
  \/ CheckoutAway \/ CheckoutBack
  \/ CheckPlain \/ CheckAll \/ PartialAddCommit \/ AddAllCommit \/ NoVerifyCommit \/ NoVerifyAll
  \/ TwoCommits \/ Decline \/ Land \/ Reset

View == <<gateOn, skipFile, skipFresh, landedSinceSkip, skipRequested, skipConsumed,
          gateBumpedAfterSkip, headMoved, reviewed, work, index, reviewedTree,
          lastDecision, lastUsedSkip, lastGateOn, lastTakesWorking, lastCmd,
          declinedWithSkip, checked>>

SkipOnceConsumedOnceACommitLands == skipConsumed => ~PendingSkip

DeclinedSkipStillPending == declinedWithSkip => PendingSkip

HeadMoveDeniesReuse ==
  /\ gateOn
  /\ reviewed
  /\ headMoved
  /\ ~PendingSkip
  => /\ ReviewVerdict(FALSE, "none") = "deny"
     /\ ReviewVerdict(FALSE, "all") = "deny"

UnreviewedFileDenies ==
  /\ gateOn
  /\ reviewed
  /\ ~headMoved
  /\ ~(work \subseteq reviewedTree)
  /\ ~PendingSkip
  => ReviewVerdict(FALSE, "all") = "deny"

PartialStageAsks ==
  /\ gateOn
  /\ reviewed
  /\ ~headMoved
  /\ work = reviewedTree
  /\ index # reviewedTree
  /\ ~PendingSkip
  => ReviewVerdict(FALSE, "some") = "ask"

StagedMismatchDenies ==
  /\ gateOn
  /\ reviewed
  /\ ~headMoved
  /\ work = reviewedTree
  /\ index # reviewedTree
  /\ index # {}
  /\ ~PendingSkip
  => /\ ReviewVerdict(FALSE, "none") = "deny"
     /\ CommitVerdict(FALSE, "none", TRUE) = "deny"

NoVerifyKeepsDeny ==
  /\ gateOn
  /\ reviewed
  /\ ~headMoved
  /\ ~(work \subseteq reviewedTree)
  /\ ~PendingSkip
  => CommitVerdict(FALSE, "all", TRUE) = "deny"

SkipCoversOnlyFirstCommit ==
  /\ checked
  /\ lastCmd = "twoCommits"
  /\ lastUsedSkip
  /\ ~reviewed
  => lastDecision = "deny"

GateOffClearsSkip == ~gateOn => /\ ~skipFile /\ ~PendingSkip

SkipHonorsGateOff == gateBumpedAfterSkip => ~PendingSkip

GateOffIgnoresCommit == ~gateOn => GateDecision(FALSE, "all", FALSE) = "ignored"
=============================================================================
