declare module "*receivables-worker?worker" {
  const WorkerConstructor: { new (options?: WorkerOptions): Worker };
  export default WorkerConstructor;
}
