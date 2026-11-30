export * as Tool from "./tool.js";
import { Effect, JsonSchema, Schema } from "effect";
import type { StandardSchemaV1 } from "@standard-schema/spec";
import type { Agent } from "./agent.js";
import type { Automation } from "./automation.js";
import type { Session } from "./session.js";
import type { SessionMessage } from "./session-message.js";
export type Metadata = Readonly<Record<string, any>>;
/**
 * Optional wire encoding of a tool's single required string field. Execution still receives the object.
 *
 * `field` names that required string field, so the tool can have other parameters. Models that take raw text then set
 * those on an optional first line, which the AI package describes and parses; the format constrains the rest.
 */
export declare const Freeform: Schema.Union<readonly [Schema.Struct<{
    readonly type: Schema.Literal<"text">;
    readonly field: Schema.optionalKey<Schema.String>;
}>, Schema.Struct<{
    readonly type: Schema.Literal<"regex">;
    readonly pattern: Schema.String;
    readonly field: Schema.optionalKey<Schema.String>;
}>, Schema.Struct<{
    readonly type: Schema.Literal<"lark">;
    readonly grammar: Schema.String;
    readonly field: Schema.optionalKey<Schema.String>;
}>]>;
export type Freeform = typeof Freeform.Type;
export declare const FreeformFormat: Schema.Literals<("lark" | "regex" | "text")[]>;
export declare const CallID: Schema.brand<Schema.String, "Tool.CallID">;
export type CallID = typeof CallID.Type;
export interface Context {
    readonly sessionID: Session.ID;
    readonly agent: Agent.ID;
    readonly messageID: SessionMessage.ID;
    readonly id: CallID;
    readonly progress: (update: Metadata) => Effect.Effect<void>;
    /**
     * Completes when the user asks the call to stop. A tool that awaits it can stop its work and fail with what it
     * has; a tool that does not is interrupted.
     */
    readonly cancel?: Effect.Effect<void>;
    /** True when the tool is invoked from inside Code Mode (`execute`). */
    readonly codemode?: boolean;
    /**
     * Set when an automation's code makes the call. No model waits on it, and nobody hears about work it leaves
     * running, so a tool must finish its work within the call.
     */
    readonly automation?: {
        readonly id: Automation.ID;
    };
    /** Calls other tools from inside this one. */
    readonly tool: Calls;
}
export interface Calls {
    /**
     * Calls another registered tool as part of this call: the same input checks, `execute` hooks and permission rules as
     * a call the model makes, with permission requests shown on this call. Fails with the tool's error.
     */
    readonly call: (name: string, input: unknown) => Effect.Effect<Result, Error>;
}
export interface Namespace {
    readonly name: string;
    readonly description: string;
}
export interface Options<CMInput extends ValueSchema<any> = ValueSchema<any>, CMOutput extends ValueSchema<any> | undefined = ValueSchema<any> | undefined> {
    readonly namespace?: string;
    readonly permission?: string;
    readonly codemode?: boolean | {
        readonly pinned?: boolean;
        readonly description?: string;
        readonly input?: CMInput;
        readonly output?: CMOutput;
    };
    /** @deprecated Use `codemode.pinned` instead. Removed in the next minor. */
    readonly pinned?: boolean;
}
export type ValueSchema<A = unknown> = Schema.Codec<A, any> | StandardSchemaV1<any, A> | JsonSchema.JsonSchema;
type InputValue<S> = 0 extends 1 & S ? any : S extends Schema.Codec<infer A, any> ? A : S extends StandardSchemaV1<any, infer A> ? A : unknown;
type OutputValue<S> = 0 extends 1 & S ? any : S extends undefined ? never : S extends Schema.Codec<infer A, any> ? A : S extends StandardSchemaV1<infer A, any> ? A : any;
declare const Error_base: Schema.Class<Error, Schema.TaggedStruct<"Tool.Error", {
    readonly message: Schema.String;
    readonly error: Schema.optional<Schema.Defect>;
    readonly metadata: Schema.optional<Schema.$Record<Schema.String, Schema.Unknown>>;
}>, import("effect/Cause").YieldableError>;
export declare class Error extends Error_base {
}
export interface TextContent extends Schema.Schema.Type<typeof TextContent> {
}
export declare const TextContent: Schema.Struct<{
    readonly type: Schema.Literal<"text">;
    readonly text: Schema.String;
}>;
export interface FileContent extends Schema.Schema.Type<typeof FileContent> {
}
export declare const FileContent: Schema.Struct<{
    readonly type: Schema.Literal<"file">;
    readonly uri: Schema.String;
    readonly mime: Schema.String;
    readonly name: Schema.optional<Schema.String>;
}>;
export declare const Content: Schema.Union<readonly [Schema.Struct<{
    readonly type: Schema.Literal<"text">;
    readonly text: Schema.String;
}>, Schema.Struct<{
    readonly type: Schema.Literal<"file">;
    readonly uri: Schema.String;
    readonly mime: Schema.String;
    readonly name: Schema.optional<Schema.String>;
}>]>;
export type Content = Schema.Schema.Type<typeof Content>;
export interface Result<Output extends ValueSchema<any> | undefined = ValueSchema<any> | undefined> {
    readonly output?: OutputValue<Output>;
    readonly content?: string | ReadonlyArray<Content>;
    readonly metadata?: Metadata;
}
export type Info<Input extends ValueSchema<any> = ValueSchema<any>, Output extends ValueSchema<any> | undefined = ValueSchema<any> | undefined, CMInput extends ValueSchema<any> = Input, CMOutput extends ValueSchema<any> | undefined = Output> = {
    readonly name: string;
    readonly input: Input;
    readonly freeform?: Freeform;
    readonly description: string;
    readonly execute: (input: InputValue<Input> | InputValue<CMInput>, context: Context) => Effect.Effect<Result<Output | CMOutput>, Error>;
    readonly output?: Output;
    readonly options?: Options<CMInput, CMOutput>;
};
