/**
 * Events-schema `graphql()` factory. NOTE: events operations must live under one
 * of the directories listed in `EVENTS_DOCUMENT_DIRS` — codegen routes the two
 * subgraph schemas by file path, not by which `graphql` is imported. See
 * `packages/trading-core/codegen.ts`.
 */
import { graphql } from "../../../symmio-subgraph/types/generated/events";

/**
 * `SendQuote` events whose `data` bytes equal the quote metadata an instant open
 * signed (`buildQuoteMetadata(uuid)`), oldest first, plus the block the
 * subgraph has indexed up to.
 *
 * Both fields are read in one request; Graph Node answers every top-level field
 * of a request from one block (assumed for the hosted provider), so an empty
 * result means "no such event up to that time", never "no such event at all".
 */
export const InstantOpenSendQuotesDocument = graphql(`
  query InstantOpenSendQuotes($data: Bytes!, $first: Int!) {
    sendQuotes(first: $first, orderBy: blockTimestamp, orderDirection: asc, where: { data: $data }) {
      quoteId
      partyA
      blockTimestamp
      transactionHash
    }
    _meta {
      block {
        timestamp
      }
    }
  }
`);
