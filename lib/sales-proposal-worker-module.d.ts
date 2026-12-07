declare module "*sales-proposal-reader.worker?worker" {
  const WorkerConstructor: { new (options?: WorkerOptions): Worker };
  export default WorkerConstructor;
}
