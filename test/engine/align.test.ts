import { describe } from "vitest";
import { alignObject, failCapable } from "../../src/engine/engines/align";
import { buildMovedIndex } from "../../src/engine/engines/movedIndex";
import { matchObjects } from "../../src/engine/engines/objectMatcher";
import { replay } from "./helpers/golden";

describe("match_objects", () => replay("match_objects", matchObjects));
describe("moved_index_build", () => replay("moved_index_build", (side) => buildMovedIndex(side)._hashes));
describe("align_object", () => replay("align_object", alignObject));
describe("fail_capable", () => replay("fail_capable", failCapable));
