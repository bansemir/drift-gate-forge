import { describe } from "vitest";
import { detectOrderBy, detectWhereConjunct } from "../../src/engine/engines/detectors/dbRules";
import { replay } from "./helpers/golden";

describe("detector db_order_by", () => replay("detector__db_order_by", detectOrderBy));
describe("detector db_where_conjunct", () => replay("detector__db_where_conjunct", detectWhereConjunct));
