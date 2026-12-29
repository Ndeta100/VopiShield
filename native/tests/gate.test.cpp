#include "guard/gate.hpp"
#include "check.hpp"

using shield::Gate;

static void startsCoveredUntilApproved() {
    Gate gate;
    CHECK(!gate.frame(0, 1, 0));
    const auto id = gate.preview();
    CHECK(!gate.frame(id, 1, 0)); // A preview alone never admits output.
    CHECK(gate.approve(id, 0));
    CHECK(gate.frame(id, 1, 1));
}

static void approvesOnlyOnce() {
    Gate gate;
    const auto id = gate.preview();
    CHECK(gate.approve(id, 0));
    CHECK(!gate.approve(id, 1));
}

static void coverInvalidatesQueuedApprovalsAndFrames() {
    Gate gate;
    const auto id = gate.preview();
    CHECK(gate.approve(id, 0));
    CHECK(gate.frame(id, 1, 0));
    gate.cover();
    CHECK(!gate.approve(id, 1));
    CHECK(!gate.frame(id, 2, 1));
}

static void oldApprovalCannotAuthorizeReplacement() {
    Gate gate;
    const auto old = gate.preview();
    const auto next = gate.preview();
    CHECK(old != next);
    CHECK(!gate.approve(old, 0));
    CHECK(!gate.frame(next, 1, 1));
    CHECK(gate.approve(next, 1));
    CHECK(!gate.frame(old, 2, 2));
    CHECK(gate.frame(next, 1, 3));
}

static void repeatedFramesDoNotRenewDeadline() {
    Gate gate;
    const auto id = gate.preview();
    CHECK(gate.approve(id, 0));
    CHECK(gate.frame(id, 1, 0));
    CHECK(!gate.frame(id, 1, Gate::timeout - 1));
    CHECK(!gate.expired(Gate::timeout - 1));
    CHECK(gate.expired(Gate::timeout));
}

static void lateFrameLatchesCover() {
    Gate gate;
    const auto id = gate.preview();
    CHECK(gate.approve(id, 0));
    CHECK(gate.frame(id, 1, 0));
    CHECK(!gate.frame(id, 2, Gate::timeout + 1));
    CHECK(gate.state == Gate::State::covered);
    CHECK(!gate.frame(id, 3, Gate::timeout + 2));
}

int main() {
    startsCoveredUntilApproved();
    approvesOnlyOnce();
    coverInvalidatesQueuedApprovalsAndFrames();
    oldApprovalCannotAuthorizeReplacement();
    repeatedFramesDoNotRenewDeadline();
    lateFrameLatchesCover();
    std::puts("Gate passed");
}
