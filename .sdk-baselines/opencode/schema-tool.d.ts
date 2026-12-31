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
declare const RegistrationError_base: Schema.Class<RegistrationError, Schema.TaggedStruct<"Tool.RegistrationError", {
    readonly name: Schema.String;
    readonly message: Schema.String;
}>, import("effect/Cause").YieldableError>;
export declare class RegistrationError extends RegistrationError_base {
}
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
        /**
         * Safe to interrupt at a Code Mode suspend and run again on resume with the same key. Set it only for tools
         * whose execution has no side effects, or whose repeated execution is harmless.
         */
        readonly idempotent?: boolean;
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
    /** A plain function, `Tool.idempotent(fn)` or `Tool.durable({ start, wait, cancel })`. */
    readonly execute: Execute<InputValue<Input> | InputValue<CMInput>, Output | CMOutput>;
    readonly output?: Output;
    readonly options?: Options<CMInput, CMOutput>;
};
/** What a tool runs for a call. */
export type Execute<Input = any, Output extends ValueSchema<any> | undefined = ValueSchema<any> | undefined> = (input: Input, context: Context) => Effect.Effect<Result<Output>, Error>;
declare const IdempotentKey: unique symbol;
declare const DurableKey: unique symbol;
/** An execute safe to interrupt at a Code Mode suspend and run again on resume with the same key. */
export type Idempotent<Input = any, Output extends ValueSchema<any> | undefined = ValueSchema<any> | undefined> = Execute<Input, Output> & {
    readonly [IdempotentKey]: true;
};
/**
 * The phases of a durable tool call. `start` begins the work and returns JSON data holding everything `wait` and
 * `cancel` need, even in a fresh process; `wait` settles it; `cancel` stops it when the call is really aborted.
 * That data is saved in Code Mode snapshots: any change must bump `RUN_STATE_FORMAT` (packages/core/src/codemode/tool.ts).
 */
export interface DurableOptions<Input = any, Output extends ValueSchema<any> | undefined = ValueSchema<any> | undefined, Data extends Schema.Json = Schema.Json> {
    readonly start: (input: Input, context: Context) => Effect.Effect<Data, Error>;
    readonly wait: (data: Data, context: Context) => Effect.Effect<Result<Output>, Error>;
    readonly cancel: (data: Data, context: Context) => Effect.Effect<void, Error>;
}
/** An execute whose work survives a Code Mode suspend and reconnects through its JSON data. */
export type Durable<Input = any, Output extends ValueSchema<any> | undefined = ValueSchema<any> | undefined, Data extends Schema.Json = Schema.Json> = Execute<Input, Output> & {
    readonly [DurableKey]: DurableOptions<Input, Output, Data>;
};
/** Direct calls run `execute`; a Code Mode call may be interrupted at a suspend and run again on resume. */
export declare const idempotent: <Input, Output extends ValueSchema<any> | undefined = ValueSchema<any> | undefined>(execute: Execute<Input, Output> & {
    readonly [DurableKey]?: never;
}) => Idempotent<Input, Output>;
/**
 * A direct call runs `start` then `wait` in the same process, and `cancel` when `wait` fails, dies or is interrupted
 * after `start` returned. A Code Mode call runs the phases durably: a suspend detaches the work, and resume waits on it again.
 */
export declare const durable: <Input, Output extends ValueSchema<any> | undefined = ValueSchema<any> | undefined, Data extends Schema.Json = Schema.Json>(options: DurableOptions<Input, Output, Data>) => Durable<Input, Output, Data>;
export declare const isIdempotent: (execute: unknown) => boolean;
/** The phases of a durable execute, or undefined for any other. */
export declare const durablePhases: (execute: unknown) => DurableOptions<unknown> | undefined;
