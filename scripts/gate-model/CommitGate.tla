----------------------------- MODULE CommitGate -----------------------------
\* The commit gate in plugins/review-loop/skills/review-loop/scripts/loop.mjs.
\* One action is one gate, git, or review step. The shell parser is left out:
\* a commit names whether it takes the working tree, the index, or a partial
\* git add earlier in the same command.
EXTENDS Naturals

VARIABLES gateOn, skipFile, landedSinceSkip, skipRequested, headMoved, reviewed,
          work, staged, lastDecision, lastUsedSkip, lastGateOn, declinedWithSkip,
          checked, cmd

vars == <<gateOn, skipFile, landedSinceSkip, skipRequested, headMoved, reviewed,
          work, staged, lastDecision, lastUsedSkip, lastGateOn, declinedWithSkip,
          checked, cmd>>

\* commitLandedSince in loop.mjs: a commit reached HEAD after the skip was asked.
CommitLandedSince == landedSinceSkip

\* pendingSkip in loop.mjs: the skip file is pending only while no commit has landed.
PendingSkip == skipFile /\ ~CommitLandedSince

\* reviewVerdict in loop.mjs for a finished review with proof and no pending
\* decisions. A pending skip asks first. HEAD past the review base denies reuse.
\* An unreviewed file denies. A later edit of a reviewed file asks. Staging all
\* counts as the reviewed tree. A partial git add asks when the staged tree
\* differs. A staged tree that is neither the review nor the base denies.
ReviewVerdict(skipOnce, stagedInCommand) ==
  IF skipOnce THEN "ask"
  ELSE IF ~reviewed THEN "deny"
  ELSE IF headMoved THEN "deny"
  ELSE IF work = "unreviewed" THEN "deny"
  ELSE IF work = "reviewedEdit" THEN "ask"
  ELSE
    LET stagedTree == IF stagedInCommand = "all" THEN "match" ELSE staged
    IN IF stagedTree = "match" THEN "ask"
       ELSE IF stagedInCommand = "some" THEN "ask"
       ELSE IF stagedTree = "base" THEN "ask"
       ELSE "deny"

\* commitVerdict in loop.mjs: --no-verify turns allow or ask into ask, and leaves deny.
CommitVerdict(skipOnce, stagedInCommand, noVerify) ==
  LET decision == ReviewVerdict(skipOnce, stagedInCommand)
  IN IF noVerify /\ decision # "deny" THEN "ask" ELSE decision

\* gateVerdicts in loop.mjs: a disabled gate writes no verdict.
GateDecision(skipOnce, stagedInCommand, noVerify) ==
  IF ~gateOn THEN "ignored"
  ELSE CommitVerdict(skipOnce, stagedInCommand, noVerify)

Init ==
  /\ gateOn = FALSE
  /\ skipFile = FALSE
  /\ landedSinceSkip = FALSE
  /\ skipRequested = FALSE
  /\ headMoved = FALSE
  /\ reviewed = FALSE
  /\ work = "unreviewed"
  /\ staged = "base"
  /\ lastDecision = "none"
  /\ lastUsedSkip = FALSE
  /\ lastGateOn = FALSE
  /\ declinedWithSkip = FALSE
  /\ checked = FALSE
  /\ cmd = [name |-> "init"]

IdleCheck ==
  /\ checked' = FALSE
  /\ lastDecision' = "none"
  /\ lastUsedSkip' = FALSE
  /\ lastGateOn' = FALSE

\* gate --on in loop.mjs.
GateOn ==
  /\ ~gateOn
  /\ gateOn' = TRUE
  /\ IdleCheck
  /\ cmd' = [name |-> "gateOn"]
  /\ UNCHANGED <<skipFile, landedSinceSkip, skipRequested, headMoved, reviewed,
                 work, staged, declinedWithSkip>>

\* gate --off in loop.mjs: the skip file is removed.
GateOff ==
  /\ gateOn
  /\ gateOn' = FALSE
  /\ skipFile' = FALSE
  /\ declinedWithSkip' = FALSE
  /\ checked' = FALSE
  /\ lastDecision' = "none"
  /\ lastUsedSkip' = FALSE
  /\ lastGateOn' = FALSE
  /\ cmd' = [name |-> "gateOff"]
  /\ UNCHANGED <<landedSinceSkip, skipRequested, headMoved, reviewed, work, staged>>

\* gate --skip-once in loop.mjs.
SkipOnce ==
  /\ gateOn
  /\ skipFile' = TRUE
  /\ landedSinceSkip' = FALSE
  /\ skipRequested' = TRUE
  /\ declinedWithSkip' = FALSE
  /\ IdleCheck
  /\ cmd' = [name |-> "skipOnce"]
  /\ UNCHANGED <<gateOn, headMoved, reviewed, work, staged>>

\* A finished review whose snapshot matches the working tree.
Review ==
  /\ reviewed' = TRUE
  /\ work' = "match"
  /\ headMoved' = FALSE
  /\ IdleCheck
  /\ cmd' = [name |-> "review"]
  /\ UNCHANGED <<gateOn, skipFile, landedSinceSkip, skipRequested, staged, declinedWithSkip>>

EditUnreviewed ==
  /\ work' = "unreviewed"
  /\ IdleCheck
  /\ cmd' = [name |-> "editUnreviewed"]
  /\ UNCHANGED <<gateOn, skipFile, landedSinceSkip, skipRequested, headMoved, reviewed,
                 staged, declinedWithSkip>>

EditReviewed ==
  /\ reviewed
  /\ work = "match"
  /\ work' = "reviewedEdit"
  /\ IdleCheck
  /\ cmd' = [name |-> "editReviewed"]
  /\ UNCHANGED <<gateOn, skipFile, landedSinceSkip, skipRequested, headMoved, reviewed,
                 staged, declinedWithSkip>>

StageAll ==
  /\ staged' = IF work = "match" THEN "match" ELSE "other"
  /\ IdleCheck
  /\ cmd' = [name |-> "stageAll"]
  /\ UNCHANGED <<gateOn, skipFile, landedSinceSkip, skipRequested, headMoved, reviewed,
                 work, declinedWithSkip>>

StagePartial ==
  /\ staged' = "partial"
  /\ IdleCheck
  /\ cmd' = [name |-> "stagePartial"]
  /\ UNCHANGED <<gateOn, skipFile, landedSinceSkip, skipRequested, headMoved, reviewed,
                 work, declinedWithSkip>>

StageBase ==
  /\ staged' = "base"
  /\ IdleCheck
  /\ cmd' = [name |-> "stageBase"]
  /\ UNCHANGED <<gateOn, skipFile, landedSinceSkip, skipRequested, headMoved, reviewed,
                 work, declinedWithSkip>>

\* Checkout moves HEAD and writes a reflog entry that is not a commit, so
\* commitLandedSince stays false (B160).
CheckoutAway ==
  /\ ~headMoved
  /\ headMoved' = TRUE
  /\ IdleCheck
  /\ cmd' = [name |-> "checkoutAway"]
  /\ UNCHANGED <<gateOn, skipFile, landedSinceSkip, skipRequested, reviewed, work,
                 staged, declinedWithSkip>>

CheckoutBack ==
  /\ headMoved
  /\ ~landedSinceSkip
  /\ headMoved' = FALSE
  /\ IdleCheck
  /\ cmd' = [name |-> "checkoutBack"]
  /\ UNCHANGED <<gateOn, skipFile, landedSinceSkip, skipRequested, reviewed, work,
                 staged, declinedWithSkip>>

Check(name, stagedInCommand, takesWorking, noVerify) ==
  LET commandStaging == IF takesWorking THEN "all" ELSE stagedInCommand
      skipOnce == gateOn /\ PendingSkip
      decision == GateDecision(skipOnce, commandStaging, noVerify)
  IN /\ lastDecision' = decision
     /\ lastUsedSkip' = skipOnce
     /\ lastGateOn' = gateOn
     /\ checked' = TRUE
     /\ skipFile' = (skipFile /\ PendingSkip)
     /\ declinedWithSkip' = FALSE
     /\ cmd' = [name |-> name]
     /\ UNCHANGED <<gateOn, landedSinceSkip, skipRequested, headMoved, reviewed, work, staged>>

CheckPlain == Check("checkPlain", "none", FALSE, FALSE)
CheckAll == Check("checkAll", "all", TRUE, FALSE)
PartialAddCommit == Check("partialAddCommit", "some", FALSE, FALSE)
AddAllCommit == Check("addAllCommit", "all", FALSE, FALSE)
NoVerifyCommit == Check("noVerifyCommit", "none", FALSE, TRUE)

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
     /\ checked' = TRUE
     /\ skipFile' = (skipFile /\ PendingSkip)
     /\ declinedWithSkip' = FALSE
     /\ cmd' = [name |-> "twoCommits"]
     /\ UNCHANGED <<gateOn, landedSinceSkip, skipRequested, headMoved, reviewed, work, staged>>

\* A declined prompt, or a chained command that fails before git commit, does
\* not land a commit, so the skip stays (B156, B158).
Decline ==
  /\ checked
  /\ lastDecision \in {"ask", "allow", "ignored"}
  /\ declinedWithSkip' = lastUsedSkip
  /\ checked' = FALSE
  /\ cmd' = [name |-> "decline"]
  /\ UNCHANGED <<gateOn, skipFile, landedSinceSkip, skipRequested, headMoved, reviewed,
                 work, staged, lastDecision, lastUsedSkip, lastGateOn>>

Land ==
  /\ checked
  /\ lastDecision \in {"ask", "allow", "ignored"}
  /\ headMoved' = TRUE
  /\ landedSinceSkip' = (landedSinceSkip \/ skipRequested)
  /\ work' = "match"
  /\ staged' = "match"
  /\ checked' = FALSE
  /\ declinedWithSkip' = FALSE
  /\ cmd' = [name |-> "land"]
  /\ UNCHANGED <<gateOn, skipFile, skipRequested, reviewed, lastDecision, lastUsedSkip, lastGateOn>>

\* git reset after a landed commit moves HEAD back. The skip stays used up (B157).
Reset ==
  /\ headMoved
  /\ landedSinceSkip
  /\ headMoved' = FALSE
  /\ work' = "unreviewed"
  /\ staged' = "base"
  /\ IdleCheck
  /\ cmd' = [name |-> "reset"]
  /\ UNCHANGED <<gateOn, skipFile, landedSinceSkip, skipRequested, reviewed, declinedWithSkip>>

Next ==
  \/ GateOn \/ GateOff \/ SkipOnce \/ Review
  \/ EditUnreviewed \/ EditReviewed
  \/ StageAll \/ StagePartial \/ StageBase
  \/ CheckoutAway \/ CheckoutBack
  \/ CheckPlain \/ CheckAll \/ PartialAddCommit \/ AddAllCommit \/ NoVerifyCommit
  \/ TwoCommits \/ Decline \/ Land \/ Reset

View == <<gateOn, skipFile, landedSinceSkip, skipRequested, headMoved, reviewed,
          work, staged, lastDecision, lastUsedSkip, lastGateOn, declinedWithSkip,
          checked>>

SkipOnceConsumedOnceACommitLands == landedSinceSkip => ~PendingSkip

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
  /\ work = "unreviewed"
  /\ ~PendingSkip
  => ReviewVerdict(FALSE, "all") = "deny"

PartialStageAsks ==
  /\ gateOn
  /\ reviewed
  /\ ~headMoved
  /\ work = "match"
  /\ staged = "partial"
  /\ ~PendingSkip
  => ReviewVerdict(FALSE, "some") = "ask"

GateOffIgnoresCommit == ~gateOn => GateDecision(FALSE, "all", FALSE) = "ignored"
=============================================================================
